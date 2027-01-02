// Production static server for the built frontend, run under PM2.
// Vite's dev server isn't meant for production, and `pm2 serve` can't do
// HTTPS — which is required here because Google refuses non-HTTPS OAuth
// redirects outside localhost. No dependencies: the frontend package
// otherwise has no runtime deps and this keeps it that way.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// This file is ESM; the shared cert helper is CommonJS and used by the
// backend too, so it's loaded through createRequire rather than duplicated.
const require = createRequire(import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV = path.join(__dirname, "..", "..", ".env");

/**
 * Reads the repo-root .env, the same file the backend loads. Done here
 * rather than relying on PM2 to inject the values, because PM2 caches a
 * process's environment and only refreshes it when restarted with
 * --update-env — so an edit to .env would otherwise appear to do nothing.
 * Real environment variables still win, for one-off overrides.
 */
function readRootEnv() {
  const values = {};
  try {
    for (const line of fs.readFileSync(ROOT_ENV, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (match) values[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    // No .env (local dev, or a container passing real env vars) — fine.
  }
  return values;
}

const fileEnv = readRootEnv();
const setting = (key, fallback) => process.env[key] || fileEnv[key] || fallback;

const PORT = Number(setting("FRONTEND_PORT", 5173));
const CERT_PATH = setting("SSL_CERT_PATH", "");
const KEY_PATH = setting("SSL_KEY_PATH", "");

// Requests under this prefix are forwarded to the backend, so the whole
// app is reachable on a single HTTPS port and a single origin. That keeps
// out of the way of anything already holding 80/443 (Traefik, here), means
// only this process needs the TLS key — Let's Encrypt's privkey.pem is
// root-readable only — and lets the backend bind to loopback instead of
// being exposed. Same-origin also removes CORS from the picture entirely.
const API_PREFIX = setting("API_PROXY_PREFIX", "/api");
const API_TARGET = setting("API_PROXY_TARGET", `http://127.0.0.1:${setting("PORT", 4000)}`);

// dist/ is the build output. public/ is checked as a fallback so a file
// dropped there after the build — notably SpendLog.apk from CI — is served
// immediately without needing a rebuild.
const ROOTS = [path.join(__dirname, "dist"), path.join(__dirname, "public")];
const INDEX = path.join(ROOTS[0], "index.html");

// The Android app is released on its own, so a container keeps it outside the
// image. Only that one file is ever served from this folder.
const RELEASES_DIR = setting("RELEASES_DIR", "");
const APK = "SpendLog.apk";

/**
 * What the downloaded app is saved as: SpendLog-0.14.0.apk. The address stays
 * the same for every version; the release workflow writes the version beside
 * the file.
 */
function apkName() {
  try {
    const version = fs.readFileSync(path.join(RELEASES_DIR, "SpendLog.version"), "utf8").trim();
    if (RELEASES_DIR && /^[0-9]+[.][0-9]+[.][0-9]+$/.test(version)) return `SpendLog-${version}.apk`;
  } catch {
    // Not recorded: the plain name.
  }
  return APK;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".apk": "application/vnd.android.package-archive",
};

/** Resolves a URL path to a real file inside one of the roots, or null. */
function resolveFile(urlPath) {
  // Strip the query/hash and normalise away any ../ traversal attempts.
  const decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  const relative = path.normalize(decoded).replace(/^([/\\])+/, "");

  if (RELEASES_DIR && relative === APK) {
    const apk = path.join(RELEASES_DIR, APK);
    if (fs.existsSync(apk)) return apk;
  }

  for (const root of ROOTS) {
    const candidate = path.join(root, relative);
    // path.join already collapsed .., so this catches escapes from the root.
    if (!candidate.startsWith(root)) continue;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

const target = new URL(API_TARGET);

/**
 * Forwards an /api request to the backend, streaming both directions so
 * request and response bodies are never buffered whole.
 */
function proxyToBackend(req, res) {
  // The prefix exists only on the public side; the backend mounts its
  // routes at the root. "/api/transactions" therefore becomes
  // "/transactions", and a bare "/api" becomes "/".
  const forwardedPath = req.url.slice(API_PREFIX.length) || "/";

  const headers = { ...req.headers, host: target.host };
  // Tell the backend what the client actually asked for; it sits on
  // loopback and would otherwise see only this proxy.
  headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";
  headers["x-forwarded-proto"] = useHttps ? "https" : "http";
  headers["x-forwarded-host"] = req.headers.host ?? "";

  const upstream = http.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path: forwardedPath,
      headers,
    },
    (backendRes) => {
      res.writeHead(backendRes.statusCode ?? 502, backendRes.headers);
      backendRes.pipe(res);
    }
  );

  upstream.on("error", (err) => {
    console.error(`Proxy to ${API_TARGET} failed:`, err.message);
    if (!res.headersSent) {
      send(res, 502, JSON.stringify({ error: "Backend unavailable" }), {
        "Content-Type": "application/json; charset=utf-8",
      });
    } else {
      res.destroy();
    }
  });

  // If the client goes away mid-request, don't leave the upstream hanging.
  req.on("aborted", () => upstream.destroy());
  req.pipe(upstream);
}

function handler(req, res) {
  // Checked before the method guard below: the API accepts POST/PATCH/DELETE,
  // while the static side is read-only.
  if (req.url === API_PREFIX || req.url.startsWith(`${API_PREFIX}/`)) {
    return proxyToBackend(req, res);
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(res, 405, "Method Not Allowed");
  }

  const file = resolveFile(req.url ?? "/");

  // No matching file: fall through to index.html so client-side routes
  // (/settings, /auth/callback, …) work on a hard refresh.
  const target = file ?? INDEX;
  if (!fs.existsSync(target)) {
    return send(res, 404, "Not found — has the frontend been built? Run: npm run build");
  }

  const ext = path.extname(target).toLowerCase();
  const headers = {
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Content-Length": fs.statSync(target).size,
  };

  // Hashed build assets are immutable; everything else must revalidate so
  // a redeploy is picked up.
  headers["Cache-Control"] = target.includes(`${path.sep}assets${path.sep}`)
    ? "public, max-age=31536000, immutable"
    : "no-cache";

  if (ext === ".apk") {
    headers["Content-Disposition"] = `attachment; filename="${apkName()}"`;
  }

  if (req.method === "HEAD") return send(res, 200, null, headers);

  res.writeHead(200, headers);
  fs.createReadStream(target).pipe(res);
}

/** Reads the TLS pair, generating a self-signed one if it isn't there. */
function readCredentials() {
  const { ensureCerts, resolveConfig } = require(
    path.join(__dirname, "..", "..", "scripts", "ensure-certs.js")
  );

  try {
    const status = ensureCerts({ ...resolveConfig(), certPath: CERT_PATH, keyPath: KEY_PATH });
    if (status !== "exists") console.log(`TLS certificate: ${status}`);
  } catch (err) {
    console.error(`Could not prepare a TLS certificate: ${err.message}`);
    process.exit(1);
  }

  return { cert: fs.readFileSync(CERT_PATH), key: fs.readFileSync(KEY_PATH) };
}

const useHttps = Boolean(CERT_PATH && KEY_PATH);
const server = useHttps ? https.createServer(readCredentials(), handler) : http.createServer(handler);

if (useHttps) {
  // A renewed certificate is picked up within half a day, without a restart.
  setInterval(() => {
    try {
      server.setSecureContext({ cert: fs.readFileSync(CERT_PATH), key: fs.readFileSync(KEY_PATH) });
    } catch (err) {
      console.error("Couldn't reload the certificate:", err.message);
    }
  }, 12 * 60 * 60_000).unref();
}

// As a container's first process, Node gets no default handling of these.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}

server.listen(PORT, () => {
  console.log(`Frontend listening on ${useHttps ? "https" : "http"}://0.0.0.0:${PORT}`);
  console.log(`  ${API_PREFIX}/* -> ${API_TARGET}`);
  if (!useHttps) {
    console.log("TLS is off (SSL_CERT_PATH / SSL_KEY_PATH not set in .env) — serving plain HTTP.");
  }
});

server.on("error", (err) => {
  if (err.code === "EACCES" && PORT < 1024) {
    console.error(
      `Cannot bind port ${PORT}: ports below 1024 need privileges. Either run\n` +
        `  sudo setcap 'cap_net_bind_service=+ep' $(which node)\n` +
        `or put a reverse proxy in front and keep FRONTEND_PORT above 1024.`
    );
  } else if (err.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use — is another copy of the frontend running?`);
  } else {
    console.error("Frontend server error:", err);
  }
  process.exit(1);
});
