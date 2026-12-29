# Running with Docker

> Related: [Deployment Overview](overview.md) · [Configuration](configuration.md) · [Production](production.md) · [Health Check](check.md)

## The image

Published as `ghcr.io/localess/localess`, for `linux/amd64` and `linux/arm64` under the same tag (Docker pulls the one
that matches the host). The arm64 build is new in 5.0.0 and not yet covered by CI's tests.

| Tag (for example) | Points at | Use |
|-----|-----------|-----|
| `5.0.0` | That release, never moves | Production: pin it, and change it to upgrade |
| `5.0` | The latest `5.0.x` patch | Patch updates on every pull |
| `5` | The latest `5.x.y` | Minor updates on every pull |
| `latest` | The latest release | Trials; not for production (an upgrade happens whenever the image is pulled) |

Unreleased versions have [their own tags](#test-images).

The root `Dockerfile` is a multi-stage build: it builds the Angular app and the server, then copies
both into a `node:24-slim` runtime with `ffmpeg` (video thumbnails) and `perl` (ExifTool metadata).

| Property | Value |
|----------|-------|
| User | `node` (not root) |
| Port | `3000` (`EXPOSE 3000`) |
| Data | `VOLUME /data`, `LOCALESS_DATA_DIR=/data` — files in `/data/storage` (unless they are in a [bucket](configuration.md#storage)), embedded Postgres in `/data/pgdata`, the generated `/data/secret.key` that encrypts the integration keys, webhook secrets and header values saved in the app. Keep it on a persistent volume, and back `secret.key` up apart from the database (or set `LOCALESS_SECRET_KEY`) |
| Command | `node server/dist/main.js` (the server at `/app/server`, the Angular build at `/app/web/dist/browser`) |
| Health check | Built in: `GET /api/health` every 30 s (60 s start period), also with [`LOCALESS_HTTP2`](configuration.md#http2) |

CI builds the image and runs the end-to-end smoke suite against it on every push and pull request to `main` and `dev`, as a single container with the embedded
Postgres (job `e2e-docker` in `.github/workflows/build.yml`; see [apps/e2e/README.md](../../apps/e2e/README.md)). The
job `e2e-upgrade` starts the image on the data of older releases ([Upgrade test](../../apps/e2e/README.md#upgrade-test-upgrade)). The
Compose setup's external Postgres is covered by the `e2e-postgres` job (the whole suite, the server not in a container).

To build it yourself instead, see [Building from source](#building-from-source).

### Test images

| Tag (for example) | Published on | Use |
|-----|--------------|-----|
| `dev` | every push to `dev` | The newest development version, with the CLI's and SDKs' `@dev` packages |
| `5.0.0-dev.20261217160258` | the same push; never moves | A test installation that changes only when you change the tag. The newest 5 are kept |
| `edge` | every push to `main` | What the next release will be |
| `5.1.0-rc.1` | a pre-release tag `v5.1.0-rc.1` on any branch | Trying a coming version; kept |

The sidebar shows which one runs (`Version: 5.0.0 (dev)`; the full version and the commit in its tooltip).

**Give a test image its own database and data volume, and expect to delete them.** Every image migrates its database
when it starts, and there is no way back. A migration can still be edited until a release ships it, and a database that
ran the older text of it may stop the next test image from starting, or a release. Never point one at production data;
to try it with real content, restore a [backup](updates.md#backups) into a separate database.

```bash
docker run -d --name localess-dev -p 3001:3000 -v localess-dev-data:/data --pull always ghcr.io/localess/localess:dev
```

No other branch publishes an image. To try one before it is merged, [build it from source](#building-from-source).

### How images are published

By `.github/workflows/build.yml`, only after every test job passed for the commit: `release-tag` (checks a tag),
`image-version` (the version and tags, `tools/scripts/image-version.mjs`), `image-platform` (one build per platform),
`image` (joins them under the tags), `image-cleanup` (deletes old test images, never a release:
`tools/scripts/prune-images.mjs`) and `release` (the GitHub release).

The image knows its version, commit and build time (the build arguments `BUILD_VERSION`, `COMMIT_SHA` and `BUILD_TIME`,
written to `/app/server/build-info.json` and compiled into the UI). When an older commit's run ends last, or is repeated, `dev` and `edge` stay with the newer commit.

**Making a release:** bump the version (`pnpm version:patch`, `:minor` or `:major`), record the migrations it ships
(`pnpm --filter @localess/server db:release`, which writes `apps/server/drizzle/released.json`: from then on they are
never edited, and a schema change is a new migration), commit both, merge it into `main`, then tag that commit and push
the tag:

```bash
git tag v5.0.1 && git push origin v5.0.1
```

The tagged commit runs the whole CI again; then the image gets the version tags and `latest`, and a GitHub release with
generated notes is created.

**Making a pre-release:** set the exact version on the branch (`pnpm version:set 5.1.0-rc.1`, any suffix after `-`
counts), commit, then tag and push `v5.1.0-rc.1` the same way. The image gets that one tag, and the GitHub release is
marked as a pre-release.

Checked first, in seconds, before anything is built (job `release-tag`): the tag must name `package.json`'s version, and
a release (no `-suffix`) must be a commit of `main`; otherwise the run fails and nothing is published. A release made in
the GitHub UI ("Draft a new release" with a new tag) publishes the image the same way; the release itself is left as
written there.

---

## Docker Compose

The recommended setup: Localess plus a dedicated Postgres container. Download the `docker-compose.yml` of the
release into an empty directory (no clone needed):

```bash
mkdir localess && cd localess
curl -fsSLO https://raw.githubusercontent.com/localess/localess/v5.2.0/docker-compose.yml
```

It defines two services:

| Service | Image | State | Notes |
|---------|-------|-------|-------|
| `localess` | `ghcr.io/localess/localess:5.2.0` | volume `localess-data` → `/data` (files) | Port `3000:3000`; `DATABASE_URL=postgres://localess:localess@postgres:5432/localess` |
| `postgres` | `postgres:18` | its own volume | The database |

`localess` waits for Postgres to report healthy, and both restart `unless-stopped`. The Postgres port
is not published; only the Compose network reaches it.

Before the first start, edit the `localess` environment in `docker-compose.yml`:

- `LOCALESS_PUBLIC_URL` — the public origin users reach (the file ships `http://localhost:3000`;
  behind a proxy, e.g. `https://cms.example.com`).
- Nothing for the first administrator: on first boot the server creates `admin@localess.local` with a generated
  password, printed in the log and written to `/data/initial-admin-password` (see
  [The first administrator](overview.md#the-first-administrator)). To choose the email, add `LOCALESS_ADMIN_EMAIL`;
  to choose the password too, `LOCALESS_ADMIN_PASSWORD`. Either way it must be changed at the first sign-in.
- Optionally change the Postgres password — in both `DATABASE_URL` and the `postgres` service's
  `POSTGRES_PASSWORD`, before the first start (Postgres only applies it when initialising its volume).
- Uncomment or add whatever else you need from [Configuration](configuration.md) — DeepL, Unsplash,
  SMTP.

Then:

```bash
docker compose up -d
docker compose logs -f localess              # migrations, the first admin's email and generated password, "listening"
docker compose exec localess node server/dist/cli.js check
```

Open `http://localhost:3000` (or your `LOCALESS_PUBLIC_URL`) and sign in with the email and password from the log
(also in `docker compose exec localess cat /data/initial-admin-password`). Localess asks for a new password straight
away; once it is changed the file is deleted.

Secrets do not have to live in the Compose file: Compose reads a `.env` file next to `docker-compose.yml` for
`${VAR}` substitution, or you can add an `env_file:` entry to the `localess` service.

---

## Single container

For a small install, run the image alone. With no `DATABASE_URL` the server starts an **embedded
Postgres** inside the `/data` volume, so one volume holds the whole install:

```bash
docker run -d --name localess \
  -p 3000:3000 \
  -v localess-data:/data \
  -e LOCALESS_PUBLIC_URL=https://cms.example.com \
  ghcr.io/localess/localess:5.2.0
docker logs localess                         # the first admin's email and generated password
```

Sign in with them and choose a new password (see [The first administrator](overview.md#the-first-administrator)).

The embedded cluster listens on `127.0.0.1` inside the container only (port
`LOCALESS_EMBEDDED_PG_PORT`, default `5433`) and is stopped cleanly when the container receives
`SIGTERM` (`docker stop`): last, after the server has stopped taking requests and its running work (webhook
deliveries, mail) has finished, so a stop logs nothing and the container exits with code 0. It is a real Postgres 18 cluster — back it up like one (see
[Updates & Backups](updates.md#backups)).

You can move from the embedded database to an external one later: `pg_dump` the embedded cluster
(see [Backups](updates.md#backups)), restore into the new server, and start with `DATABASE_URL` set.

### Running the CLI against an embedded database

The CLI connects to the database itself, so run it next to the server:

```bash
docker exec localess node server/dist/cli.js check
```

With the embedded database, the CLI finds the cluster the running server already started in
`/data/pgdata` and attaches to it (leaving it running when it exits); with the server stopped, it
starts the cluster itself. The image has no `pg_dump`; to dump the embedded database see
[Backups](updates.md#backups).

---

## Building from source

To run unreleased code, or to change the image, build it from a clone of the repository:

```bash
git clone https://github.com/localess/localess.git && cd localess
docker build -t localess .                   # then `docker run … localess` as above
```

With Compose, replace `image: ghcr.io/localess/localess:…` in `docker-compose.yml` with `build: .` and start with
`docker compose up -d --build`. To build the other architecture as well (an amd64 image on an Apple Silicon Mac, or
the reverse), use `docker buildx build --platform linux/amd64,linux/arm64`; the one that is not native builds under
emulation and takes several times longer.

---

## Health checks

`GET /api/health` returns `200 {"status":"ok"}` when the database answers, and is public. The image's
`HEALTHCHECK` already uses it (`docker ps` shows `healthy`); use it for orchestrator and
load-balancer probes too. For a full report of what is
configured, use the [`check` command](check.md).
