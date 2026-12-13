# Updates, Backups and Rollback

> Related: [Deployment Overview](overview.md) · [Docker](docker.md) · [Production](production.md) · [Health Check](check.md)

## Upgrading

An upgrade is: new image, restart. Pending database migrations apply automatically on boot. The release notes
on GitHub list the versions; the image tags are described in [Docker](docker.md#the-image).

**Docker Compose** — change the version in `docker-compose.yml` (`image: ghcr.io/localess/localess:<new version>`),
then:

```bash
docker compose pull
docker compose up -d
docker compose logs -f localess
docker compose exec localess node server/dist/cli.js check
```

For new settings, compare your `docker-compose.yml` with the new release's
(`https://raw.githubusercontent.com/localess/localess/v<new version>/docker-compose.yml`); the upgrade notes below
list the ones that matter.

**Single container** — pull the new tag, then replace the container on the same volume:

```bash
docker pull ghcr.io/localess/localess:<new version>
docker stop localess && docker rm localess
docker run -d --name localess -p 3000:3000 -v localess-data:/data … ghcr.io/localess/localess:<new version>
```

**Built from source** (see [Building from source](docker.md#building-from-source)) — `git pull`, then
`docker compose up -d --build`, or `docker build -t localess .` and replace the container as above.

**Bare Node**

```bash
git pull
pnpm install --frozen-lockfile
pnpm version:generate && pnpm build:prod && pnpm server:build
# restart the process (systemctl restart localess, …)
```

Users stay signed in through the restart: sessions live in the database. A tab opened or reloaded while the server is
down shows "The server is unavailable. Retrying…" on its loading screen and opens the page asked for once the server
answers; tabs already open reconnect on their own.

**Take a backup before every upgrade** (below). Migrations are forward-only: there is no
"migrate down", so the backup is your way back.

### Upgrade notes

- **5.0.0: Google and Microsoft sign-in removed.** The community edition signs in with email and password only. The
  upgrade drops the users' Google and Microsoft links and signs out everyone who has no password; their accounts, roles
  and content stay. Give each of them a password with **Admin → Users → ⋮ → Copy password reset link** (or "Forgot
  password?" on the login page, with SMTP). The Users list shows *No password* for them. The `LOCALESS_AUTH_*`,
  `LOCALESS_GOOGLE_CLIENT_*` and `LOCALESS_MICROSOFT_*` variables are ignored and can be removed. See
  [Social login](../roadmap/social-login.md).
- **Integrations in Admin → Settings.** DeepL, Google Cloud Translation and Unsplash can now be connected in the app;
  installs that set them in the environment keep working unchanged, and their cards are read-only. An install with
  **both** `DEEPL_API_KEY` and `GOOGLE_CLOUD_PROJECT` set used to send everything to DeepL; it now sends Google the
  language pairs DeepL doesn't support, and retries on Google when DeepL fails (key, quota, network). Set
  `LOCALESS_TRANSLATE_PRIMARY` to pick the provider tried first. See
  [Configuration](configuration.md#integrations-environment-or-admin--settings).

### How migrations behave

- They run before the server starts listening, inside a Postgres advisory lock. With several
  instances, the first one migrates and the rest wait, then find nothing to do.
- If a migration fails, the server exits and does not serve requests. Fix the cause (see the log),
  or roll back.
- `db:migrate` runs them on demand without starting the server — useful as a separate deploy step.

---

## Backups

All state lives in two places. Back up both, at the same time, so the files match the rows that
reference them.

| What | Where | How |
|------|-------|-----|
| Database | External Postgres, or the embedded cluster in `$LOCALESS_DATA_DIR/pgdata` | `pg_dump` (or your provider's snapshots / point-in-time recovery) |
| Files | `$LOCALESS_DATA_DIR/storage` (`/data/storage` in Docker) | Any file-level copy: `rsync`, `tar`, volume snapshots |
| Secret key | `$LOCALESS_DATA_DIR/secret.key` (`/data/secret.key` in Docker), unless `LOCALESS_SECRET_KEY` is set | Copy it once, **apart from the database backups** (a password manager), and again after each [rotation](#rotating-the-secret-key): a backup needs the key that was current when it was taken. Without it, keys saved in Admin → Settings → Integrations, and webhook secrets and header values, can't be read and must be entered again |

**Docker Compose:**

```bash
docker compose exec -T postgres pg_dump -U localess -Fc localess > localess-$(date +%F).dump
docker compose exec -T localess tar czf - -C /data storage > storage-$(date +%F).tgz
```

**Single container with the embedded database:** the image has no `pg_dump`, and the embedded
cluster only listens on `127.0.0.1` inside the container. Either borrow `pg_dump` from a Postgres
image that joins the container's network namespace while it runs:

```bash
docker run --rm --network container:localess postgres:18 \
  pg_dump -Fc postgres://localess:localess@127.0.0.1:5433/localess > localess-$(date +%F).dump
```

…and copy the files with `docker exec localess tar czf - -C /data storage > storage-$(date +%F).tgz`. Or stop the container and copy the whole `/data`
volume, which then contains both the database and the files:

```bash
docker stop localess
docker run --rm -v localess-data:/data -v "$PWD":/backup busybox \
  tar czf /backup/localess-data-$(date +%F).tgz -C /data .
docker start localess
```

Never copy `pgdata` while the server is running — a file copy of a live Postgres cluster is not a
consistent backup.

The platform thumbnails and previews (`spaces/*/assets/*/renditions/`) are rebuilt on demand; excluding them makes
backups smaller. Task archives under `tasks/` are temporary export/import files.

### Restoring

1. Stop Localess.
2. Restore the database (`pg_restore --clean --if-exists -d <db> localess.dump`, or put the
   `pgdata` copy back) and the storage directory from the **same** backup.
3. Start the image version that the backup was taken with, or a newer one (a newer one migrates
   forward on boot).
4. Publish (or edit) once in each space you care about. Until then the public API serves the restored data under
   the backup's `cv` values, which caches may hold from before; the next change moves the space to a `cv` that was
   never used before (versions are time-based, see [CDN caching](../cdn-caching.md#the-cv-cache-version-pattern)).

### Rotating the secret key

The secret key encrypts the keys saved in the app (integration keys, webhook secrets and header values). Rotate it when it may have leaked, or as routine. Each encrypted
value names the key that encrypted it (a fingerprint, never the key), so the new key takes over while the old one still
decrypts what it encrypted. At boot, a server that has previous keys moves every value to the current key, in the
background and in one transaction (a boot without previous keys runs no query for it); `check` says when the old key
encrypts nothing any more. Nothing has to be entered again. `secret:reseal` does the same move by hand.

**With the generated `secret.key`** (one instance, the default):

```bash
docker compose exec localess node server/dist/cli.js secret:rotate   # a new key on the file's first line, the old one kept below
docker compose restart localess                                      # encrypts with the new key, moves every value to it
docker compose exec localess node server/dist/cli.js check           # ✓ secret key rotation: … previous keys … seal nothing now
```

Then copy the new key apart from the database backups, and delete the old key's line from `secret.key` (keep a copy of
it as well: backups taken before the rotation need it). Blank lines and lines starting with `#` are ignored.

**With `LOCALESS_SECRET_KEY`** (several instances, or a key from a secret manager), in phases, so that during a rolling
restart no instance meets a value encrypted with a key it doesn't have:

1. Add the new key to `LOCALESS_SECRET_KEY_PREVIOUS` (comma-separated) on every instance and restart them: all of
   them can now decrypt with it.
2. Make the new key `LOCALESS_SECRET_KEY`, put the old one in `LOCALESS_SECRET_KEY_PREVIOUS`, and restart. The first
   instance up moves every value to the new key; the others, still on step 1's settings, can decrypt it.
3. Run `check`: nothing is left on the old key.
4. Remove the old key from `LOCALESS_SECRET_KEY_PREVIOUS` and restart. Keep a copy for the backups taken before.

With one instance, steps 1 and 2 can be one restart. `secret:rotate` with `LOCALESS_SECRET_KEY` set prints these
steps. A value encrypted with a key the server doesn't have is left as it is, with a warning in the log (the server
still starts) and in `check`: add that key to `LOCALESS_SECRET_KEY_PREVIOUS` and restart, or enter the value again.
`secret:reseal` moves the values by hand (it exits 1 when one can't be decrypted); it can be run at any time.

**Restoring an older backup** after a rotation: the backup's values name the key of their time. Give it back in
`LOCALESS_SECRET_KEY_PREVIOUS` (or as a line of `secret.key`) and restart.

---

## Rollback

Because migrations only go forward, a newer schema may not work with older code. To roll back an
upgrade:

1. Stop Localess (`docker compose down`, or `docker stop localess`).
2. Restore the database backup taken before the upgrade (files too, if anything was uploaded since).
3. Start the previous version: put its tag back in `docker-compose.yml` and `docker compose up -d` (or `docker run …`
   with the previous tag); built from source or bare Node, check out the previous release tag and build it.

If the upgrade contained no migrations (nothing new in `apps/server/drizzle/`), starting the previous
version is enough.

Changes made between the upgrade and the rollback are lost with the restore — keep the window short,
or export the affected spaces first (Tasks → Export) and re-import after.
