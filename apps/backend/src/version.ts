import fs from "fs";
import path from "path";

/**
 * The deployed version, read from the package.json the release script
 * stamps. The whole monorepo ships as one version, so this is also what
 * the mobile app compares itself against when it checks for an update.
 *
 * __dirname is apps/backend/src under tsx and apps/backend/dist once
 * compiled, so package.json is one level up either way.
 */
function readVersion(): string {
  try {
    const manifest = path.resolve(__dirname, "..", "package.json");
    return JSON.parse(fs.readFileSync(manifest, "utf8")).version ?? "0.0.0";
  } catch {
    // A missing or unreadable manifest shouldn't stop the server booting;
    // clients treat 0.0.0 as "older than anything" and won't nag.
    return "0.0.0";
  }
}

export const APP_VERSION = readVersion();

/** Written beside SpendLog.apk by the release workflow: the version of that file. */
const APK_VERSION_FILE = "SpendLog.version";

/**
 * The version to offer phones. The server and the Android app are put live
 * separately, so this is the older of the two: never a version whose app
 * can't be downloaded yet, and never an app ahead of the server it talks to.
 * With nothing recorded about the app, it is the server's own version.
 */
export function offeredVersion(releasesDir = process.env.RELEASES_DIR, server = APP_VERSION): string {
  if (!releasesDir) return server;
  let app: string;
  try {
    app = fs.readFileSync(path.join(releasesDir, APK_VERSION_FILE), "utf8").trim();
  } catch {
    return server;
  }
  if (!/^[0-9]+[.][0-9]+[.][0-9]+$/.test(app)) return server;
  return app.localeCompare(server, "en", { numeric: true }) < 0 ? app : server;
}
