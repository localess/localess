# Localess — one container: the NestJS server serving the Angular app and the API on port 3000.
# Without DATABASE_URL it starts an embedded Postgres inside the /data volume; with it, it uses that
# database (see docker-compose.yml). Uploaded files live in /data/storage either way.

# --- Build: Angular app + server -------------------------------------------------------------------
FROM node:24-slim AS build
WORKDIR /app

# Dependencies first, from the lockfile alone, so this layer survives source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm at the version pinned by `packageManager`. Not Corepack: it can't launch pnpm 12 (no bin/pnpm.cjs).
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
RUN pnpm fetch

COPY . .
# What this build is (`pnpm version:generate`). The commit it is built from; CI passes it, a local build says
# `local-build`. Declared here, after the dependency layers, so a new commit does not invalidate them.
ARG COMMIT_SHA
# The version the app shows when it isn't package.json's: CI names a test image `5.0.0-dev.<date>`.
ARG BUILD_VERSION
# When it was built, now unless given: CI builds each platform apart and gives all of them one time, since the app asks
# for a reload when the server's build is newer than its own.
ARG BUILD_TIME
# Builds the app and the server, then `pnpm deploy` writes a self-contained copy of the server to
# /deploy/server: its build, migrations, @localess/shared and production dependencies only.
RUN pnpm install --offline --frozen-lockfile \
  && pnpm version:generate && pnpm build:prod && pnpm server:build \
  && pnpm --filter @localess/server deploy --prod /deploy/server

# --- Runtime ---------------------------------------------------------------------------------------
FROM node:24-slim
# ffmpeg: video thumbnails. perl: exiftool (asset metadata). Debian, not Alpine: sharp, exiftool and
# the embedded Postgres binaries are built against glibc.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg perl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /deploy/server server
# Gitignored, so `pnpm deploy` leaves it out.
COPY --from=build /app/apps/server/build-info.json server/build-info.json
# The server looks for the Angular build at ../web/dist/browser relative to itself.
COPY --from=build /app/apps/web/dist/browser web/dist/browser

# Postgres refuses to run as root, so the whole server runs as the image's `node` user.
RUN mkdir -p /data && chown node:node /data
USER node

ENV NODE_ENV=production \
    PORT=3000 \
    LOCALESS_DATA_DIR=/data
VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD ["node", "server/dist/healthcheck.js"]

CMD ["node", "server/dist/main.js"]
