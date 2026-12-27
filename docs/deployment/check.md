# Checking an Installation

> Related: [Deployment Overview](overview.md) · [Configuration](configuration.md) · [Docker](docker.md)

## Running it

```bash
pnpm localess check                                  # from a checkout
docker compose exec localess node server/dist/cli.js check # Docker Compose
```

For a single container with the embedded database, see
[Running the CLI against an embedded database](docker.md#running-the-cli-against-an-embedded-database).

`check` reads the same environment variables as the server, connects to the database and reports
what the install has and lacks. It changes nothing except one thing: like every CLI command that
opens the database, it **applies pending migrations** when it connects (the same advisory-locked step the server runs on
boot).

Exit code is **0** when nothing failed and **1** when any line is a failure (or when the database
cannot be reached at all — then the command prints the connection error instead of a report).
Warnings do not affect the exit code, so `check` works as a deploy gate.

## Reading the output

One line per check, marked `✓` (ok), `!` (warning — optional feature off or degraded) or `✗`
(failure — the install is not usable):

```
✓ database: Postgres 18.4, reachable, migrations applied
✓ admin user: 1 admin(s)
✓ storage: writable (the folder /data/storage)
✓ ffmpeg: available (video thumbnails)
! password reset email: no SMTP — admins create reset links in Admin → Users
✓ DeepL: env (DEEPL_API_KEY)
! Google Cloud Translation: off (connect it in Admin → Settings → Integrations, or set GOOGLE_CLOUD_PROJECT)
! Unsplash: UI (not verified)
! secret key: generated in /data/secret.key: keep the data directory persistent, and back it up apart from the database
✓ trusted proxies: X-Forwarded-* believed from loopback, linklocal, uniquelocal
```

| Check | Can be | Meaning / fix |
|-------|--------|---------------|
| `database` | ✓ | Connected and migrated. Says *embedded Postgres in …/pgdata* when `DATABASE_URL` is unset |
| `admin user` | ✓ / ✗ | ✗ means nobody can administer the install: run `admin:create --email <email>` |
| `storage` | ✓ / ✗ | Writes, reads, lists and deletes a test file, and names the folder or the bucket. ✗ says which step failed. A folder: it is read-only, or owned by another user (the image runs as `node`). A bucket: its name, region or credentials are wrong, or a permission is missing ([what each service needs](configuration.md#storage)) |
| `ffmpeg` | ✓ / ! | ! : video thumbnails will fail. Install ffmpeg or set `LOCALESS_FFMPEG_PATH` |
| `password reset email` | ✓ / ! | ! : no `LOCALESS_SMTP_URL`; admins hand out reset links instead |
| `DeepL`, `Google Cloud Translation`, `Unsplash` | ✓ / ! | ✓ `env (<variable>)` or `UI` (saved in Admin → Settings and working). ! : `off`, `UI, switched off`, `UI (not verified)` (saved without a test; clears on the first successful call), `key rejected`, `quota reached`, or `key unreadable` (saved with another secret: enter it again, or give back the key that saved it: `LOCALESS_SECRET_KEY`, `secret.key`, or `LOCALESS_SECRET_KEY_PREVIOUS` after a rotation) |
| `secret key` | ✓ / ! | ✓ `LOCALESS_SECRET_KEY`, or not needed yet. ! : the key is the generated `secret.key`: keep the data directory persistent and back the file up apart from the database |
| `secret key rotation` | ✓ / ! | Only with previous keys, or values on them. ✓ every value is on the current key: the previous ones can be removed. ! : values still on a previous key (moved at the next boot, or by `secret:reseal`), or on a key the server doesn't have. See [Rotating the secret key](updates.md#rotating-the-secret-key) |
| `trusted proxies` | ✓ | The proxies whose `X-Forwarded-*` headers are believed (`LOCALESS_TRUST_PROXY`), or `none` |
| `public url` | ! | Only shown when `LOCALESS_PUBLIC_URL` is unset. Set it behind a reverse proxy so reset links use the public origin. With `LOCALESS_SMTP_URL` it is required: the server and the CLI refuse to start without it |

Warnings are fine for features you do not use. See [Configuration](configuration.md) for every
variable.

## `check` vs `/api/health`

`GET /api/health` is the cheap liveness probe for load balancers and orchestrators: it only proves
the process is up and the database answers. `check` is the operator's report on configuration, run
by hand or after a deploy.
