# Deployment Overview

> Related: [Docker](docker.md) · [Running in the Cloud](cloud.md) · [Configuration](configuration.md) · [Production](production.md) · [Updates & Backups](updates.md) · [Health Check](check.md) · [Migrating from Firebase](migrate-from-firebase.md)

## What you deploy

Localess is **one Node.js process** (the NestJS server in `apps/server/`). On a single port (`PORT`,
default `3000`) it serves:

| Path | What |
|------|------|
| `/` | The Angular admin UI (the production build in `apps/web/dist/browser`, with SPA fallback) |
| `/api/cdn/v1/**` | The CDN API used by your apps and SDKs (also answered on its pre-5.0 path `/api/v1/**`) |
| `/api/management/v1/**` | The Management API used by the CLI and CI |
| `/api/auth/**`, `/api/app/**` | Session login and the API the admin UI uses |
| `/api/health` | Liveness probe — `{"status":"ok"}` when the database answers |

The process also runs the background task worker (translation imports, Translate Locale) and, after an upgrade that
reads more from images and videos, reads their metadata again.

It needs two kinds of state:

| State | Where |
|-------|-------|
| **Postgres** | `DATABASE_URL`, or — when unset — an embedded Postgres cluster the server starts itself in `$LOCALESS_DATA_DIR/pgdata` |
| **Files** (asset originals, their thumbnails and previews, task archives) | The filesystem, in `$LOCALESS_DATA_DIR/storage` (override with `LOCALESS_STORAGE_DIR`), or a bucket on [AWS S3, Google Cloud Storage or Cloudflare R2](configuration.md#storage) |

Database migrations run automatically on every boot. There is no separate provisioning step, no
cloud account, and no build-time configuration: everything is read from environment variables at
start-up (see [Configuration](configuration.md)), so one build serves every install.

---

## Requirements

| Requirement | Notes |
|-------------|-------|
| Docker (with Compose) | For the Docker paths — the image contains everything else |
| — or Node.js 24 + pnpm | For a bare-Node install (`engines.node: 24`; install pnpm with `npm install -g pnpm`; Corepack can't launch pnpm 12) |
| `ffmpeg` | Video thumbnails. Without it, video assets upload but get no thumbnail |
| `perl` | Used by ExifTool for asset metadata extraction on Linux |
| Postgres | Optional. Postgres 18 or later via `DATABASE_URL`, a database in UTF8 (anything else is refused at boot); otherwise the embedded one, also 18, is used (the Compose file ships Postgres 18) |
| Persistent disk | For `$LOCALESS_DATA_DIR` (files, and the embedded database if used). [Not needed](production.md#without-a-persistent-disk) with an external Postgres, a bucket and `LOCALESS_SECRET_KEY` |

---

## Three ways to run it

| Way | Database | Good for |
|-----|----------|----------|
| [Docker Compose](docker.md#docker-compose) | Separate `postgres` container | The recommended production setup |
| [Single container](docker.md#single-container) | Embedded Postgres in the `/data` volume | Small installs, trials, one-box setups |
| [Bare Node](#bare-node) | Embedded, or any Postgres via `DATABASE_URL` | Hosts without Docker, local development |

On a cloud's container service instead (Google Cloud Run, AWS ECS, Cloudflare Containers), always running or started on
request: [Running in the Cloud](cloud.md).

Whichever you pick, put a TLS-terminating reverse proxy in front of it for anything public, and
ideally a CDN in front of `/api/cdn/v1` — see [Production](production.md).

### Bare Node

From a checkout:

```bash
pnpm install --frozen-lockfile                                             # every workspace, one lockfile
pnpm version:generate                                                      # writes apps/server/build-info.json (version, commit, build time), before both builds
pnpm build:prod                                                            # Angular → apps/web/dist/browser
pnpm server:build                                                          # server → apps/server/dist

export LOCALESS_DATA_DIR=/var/lib/localess                                 # files (+ embedded Postgres when DATABASE_URL is unset)
export DATABASE_URL=postgres://user:pass@db:5432/localess                  # optional
export LOCALESS_PUBLIC_URL=https://cms.example.com
node apps/server/dist/main.js                                              # first boot: prints the admin's generated password
```

The server finds the Angular build relative to its own location; set `LOCALESS_STATIC_DIR` if you
put it elsewhere. `LOCALESS_DATA_DIR` defaults to `.data` in the repository root (resolved from the server's own
location, so the server and the CLI always agree); set it to an absolute path to keep data elsewhere. Run the process under a supervisor (systemd or similar) that restarts it and sends
`SIGTERM` to stop it — the server shuts the embedded Postgres down cleanly on exit, after its own work.

---

## The first administrator

There is no sign-up page and no setup wizard, and the first admin's password is never shown on a page: a fresh install
reachable from the internet must not hand its admin account to whoever opens it first.

**On first boot**, while the database has no users, the server creates an administrator and a "Hello World" space:

- **Email:** `LOCALESS_ADMIN_EMAIL`, or `admin@localess.local` when it is unset (change it later under **Me**).
- **Password:** `LOCALESS_ADMIN_PASSWORD` (at least 6 characters), or, when it is unset, a **generated** one (24 random
  characters). A generated password is printed once in the server log and written to
  `$LOCALESS_DATA_DIR/initial-admin-password` (`/data/initial-admin-password` in the Docker image), readable by the
  server's user only:

  ```text
  WARN [FirstAdminService] Created the first admin and the "Hello World" space. Sign in with this account and choose a new password:

    ┌──────────────────────────────────────┐
    │  email:    admin@localess.local      │
    │  password: NKGklmcUfrzfSIv686CWTRMk  │
    └──────────────────────────────────────┘

  Also in /data/initial-admin-password, deleted once the password is changed.
  ```

  In a terminal the email and password are bold bright green inside the yellow warning (no colours with `NO_COLOR`).

  Read it with `docker compose logs localess`, `docker logs localess`, or
  `docker exec localess cat /data/initial-admin-password`.

**At the first sign-in the admin must choose a new password.** Until they do, the app shows only the "Choose a new
password" form, and the server answers every other App API call with 403 `PASSWORD_CHANGE_REQUIRED`. Once it is changed
(or reset with a reset link), the file is deleted and the password in the log, or in `LOCALESS_ADMIN_PASSWORD`, no longer
works. Both variables are ignored once any user exists, so you can remove them after the first start.

**With the CLI** instead: `pnpm localess admin:create --email <email> [--name <name>]`. The password comes from
`LOCALESS_ADMIN_PASSWORD` (then it must be changed at first sign-in, like above) or an interactive prompt (then it is the
admin's own) — never a flag. See [The CLI](#the-cli). Start the server only afterwards, or it generates an admin of
its own first.

Everyone else is added from **Admin → Users**. The password the admin types there must be changed at the user's first
sign-in too, unless the admin unticks **Change password at first sign-in**.

---

## The CLI

One command-line tool ships with the server:

```bash
pnpm localess <command>              # from a checkout (runs apps/server/dist/cli.js)
docker compose exec localess node server/dist/cli.js <command>   # in Docker
```

| Command | Does |
|---------|------|
| `db:migrate` | Apply pending migrations and exit (the server also does this on boot) |
| `check` | Report what the install has and lacks — see [Health Check](check.md) |
| `admin:create --email <e> [--name <n>]` | Create an administrator and the "Hello World" space |
| `secret:rotate` | Put a new secret key first in `secret.key`; the old one still decrypts. With `LOCALESS_SECRET_KEY`, prints the steps — see [Rotating the secret key](updates.md#rotating-the-secret-key) |
| `secret:reseal` | Encrypt every saved secret again with the current key (the server does it at boot when it has previous keys) |

Shortcut: `pnpm localess:check`. Spaces from a Firebase-era install are imported in the admin UI — see [Migrating from Firebase](migrate-from-firebase.md).

The CLI reads the same environment variables as the server, so run it with the same
`DATABASE_URL` / `LOCALESS_DATA_DIR`. With the **embedded** database, see
[Running the CLI against an embedded database](docker.md#running-the-cli-against-an-embedded-database).

---

## Local development

```bash
pnpm dev   # API on :3000 (embedded Postgres in .data at the repo root) + Angular dev server on :4200, proxying /api to :3000
```

The server restarts on every change (compiled with SWC); type errors are printed by a `tsc` watcher next to it.
Environment variables can go in `apps/server/.env` (gitignored, loaded by `pnpm dev` only). The first run creates an
admin (`LOCALESS_ADMIN_EMAIL` / `LOCALESS_ADMIN_PASSWORD`, or a generated password in the log and in
`.data/initial-admin-password`), who chooses a new password at first sign-in. `LOCALESS_TRANSLATE_PROVIDER=stub` gives a fake machine translator and
`LOCALESS_WEBHOOK_ALLOW_INTERNAL=true` lets webhooks hit `localhost`.
