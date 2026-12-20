# SpendLog as one image with two parts: the backend (the default command) and
# the web server that fronts it (node apps/frontend/server.js). GitHub builds it
# (.github/workflows/image.yml), never the server. Nothing secret goes in:
# settings are given when it starts, and the statements, bills and Android app
# live in /data, outside it.
FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json ./apps/frontend/

# --ignore-scripts: the only one is Flutter's, for a development machine.
FROM base AS build
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY apps/backend ./apps/backend
COPY apps/frontend ./apps/frontend
# Baked into the pages. The web server passes /api on to the backend.
ENV VITE_API_URL=/api
RUN npm run build

FROM base AS packages
# npm puts a package here instead when another part wants a different version of it.
RUN npm ci --no-audit --no-fund --ignore-scripts --omit=dev --workspace apps/backend && mkdir -p apps/backend/node_modules

FROM node:24-bookworm-slim
ENV NODE_ENV=production STATEMENT_FILE_DIR=/data/statements RECEIPT_FILE_DIR=/data/receipts RELEASES_DIR=/data/releases
WORKDIR /app
COPY --from=packages /app/node_modules ./node_modules
COPY --from=packages /app/apps/backend/node_modules ./apps/backend/node_modules
COPY --from=build /app/apps/backend/dist ./apps/backend/dist
COPY --from=build /app/apps/frontend/dist ./apps/frontend/dist
COPY apps/backend/package.json ./apps/backend/
COPY apps/frontend/package.json apps/frontend/server.js ./apps/frontend/
COPY scripts/ensure-certs.js ./scripts/
CMD ["node", "apps/backend/dist/server.js"]
