# Configuration

> Related: [Deployment Overview](overview.md) · [Docker](docker.md) · [Production](production.md) · [Health Check](check.md)

Localess is configured entirely by environment variables, read when the server (or CLI) starts.
There is no build-time configuration: change a value and restart. Invalid values (a malformed URL,
an unknown log level) stop the server at boot with an error naming the variable. The source of
truth is `apps/server/src/infra/config/config.ts`. One variable is outside it: `LOCALESS_LOGIN_RATE_LIMIT` is read at each
sign-in and not checked at boot, so give it a number.
Every variable is listed with its default and a short description in
[`apps/server/.env.example`](../../apps/server/.env.example), a starting point for `apps/server/.env` or a
Compose environment.

Run [`check`](check.md) after changing configuration to see what is enabled.

---

## Server

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `3000` | Listen port |
| `HOST` | `0.0.0.0` | Listen address |
| `LOCALESS_HTTP2` | `false` | `true`: speak HTTP/2 instead of HTTP/1. For Cloud Run only, see [HTTP/2](#http2). Another value than `true` or `false` stops the server at boot |
| `LOCALESS_PUBLIC_URL` | the request's origin | Public origin, e.g. `https://cms.example.com`. Used for password reset links. Set it whenever a proxy sits in front. **Required with `LOCALESS_SMTP_URL`**: reset emails always link to it, never to the request's `Host` / `X-Forwarded-Host` (which the caller chooses), and the server refuses to start without it |
| `LOCALESS_TRUST_PROXY` | `loopback,linklocal,uniquelocal` | The proxies whose `X-Forwarded-For` / `-Proto` / `-Host` are believed: comma-separated IPs, CIDRs, or `loopback` (127.0.0.0/8, ::1), `linklocal` (169.254.0.0/16, fe80::/10), `uniquelocal` (10/8, 172.16/12, 192.168/16, fc00::/7); `none` for none. The client address (login rate limit, sessions) is the last address in `X-Forwarded-For` that isn't one of them. A proxy on a public address (a cloud load balancer, Cloudflare) must be listed. With no proxy in front (the server reached directly, on an intranet or a LAN), set `none`: the default trusts private addresses, so a client on one could choose its own address with `X-Forwarded-For` and get past the per-IP sign-in limit. `true` (trust everything) is refused: it lets any client choose its address. See [Production](production.md) |
| `LOCALESS_STATIC_DIR` | `apps/web/dist/browser` in the checkout | Angular build to serve. Empty string → serve the API only |
| `LOCALESS_LOG_LEVEL` | `log` | `fatal`, `error`, `warn`, `log`, `debug`, `verbose`. `debug` and up include the embedded Postgres log |

### HTTP/2

Leave `LOCALESS_HTTP2` off unless Localess runs on **Google Cloud Run**. Cloud Run limits a request to 32 MiB over HTTP/1,
and not at all over HTTP/2; the [Google Cloud guide](google-cloud.md#files-over-32-mib-http2) switches it on.

With `true`, the port speaks **only** unencrypted HTTP/2 (h2c):

| | `false` (default) | `true` |
|---|---|---|
| Cloud Run | Without `--use-http2` | With `--use-http2` |
| A browser opening the port directly, `docker compose up` | Works | No answer: browsers use HTTP/2 over HTTPS only |
| nginx, Caddy, Traefik, a load balancer | Works | No answer, unless it is set to use h2c towards Localess |
| `curl` | Works | With `--http2-prior-knowledge` |
| The image's health check | Works | Works |

**Users get HTTP/2 without it.** What the browser speaks is decided by the proxy that has the certificate; the setting is
only about the last step, from the proxy to Localess.

The log says which one is on: `Localess listening on http://0.0.0.0:3000 (HTTP/2 only: LOCALESS_HTTP2)`.

## Instance label

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_INSTANCE_NAME` | – | A label that tells installations apart, e.g. `Production` or `Test`: shown in the sidebar and on the login page. Unset or blank: no label |
| `LOCALESS_INSTANCE_COLOR` | `primary` | The label's color: `primary`, `secondary`, `outline` or `destructive`. Another value stops the server at boot |

It is configuration of the deployment, not data: a test environment filled with a copy of the production database
keeps its own label.

## Database

| Variable | Default | Purpose |
|----------|---------|---------|
| `DATABASE_URL` | – | External Postgres, 18 or later, database in UTF8 (anything else is refused at boot; Postgres images default to UTF8), e.g. `postgres://user:pass@host:5432/localess`. Unset → embedded Postgres |
| `LOCALESS_DATA_DIR` | `.data` in the repo root (`/data` in the image) | Root of local state. The embedded cluster lives in `$LOCALESS_DATA_DIR/pgdata` |
| `LOCALESS_EMBEDDED_PG_PORT` | `5433` | Port of the embedded Postgres; it binds to `127.0.0.1` only |

Migrations run on every boot under a Postgres advisory lock, so several instances may start at the
same time. `db:migrate` runs them without starting the server.

## Storage

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_STORAGE_URL` | – | The bucket for files (asset originals, their platform thumbnails and previews, task archives), in one of the forms below. Unset: a folder on the server |
| `LOCALESS_STORAGE_DIR` | `$LOCALESS_DATA_DIR/storage` | That folder; ignored with a bucket |
| `LOCALESS_R2_ACCESS_KEY_ID` / `LOCALESS_R2_SECRET_ACCESS_KEY` | – | The S3 credentials of an R2 API token. Required with a Cloudflare R2 bucket |
| `LOCALESS_UPLOAD_MAX_MB` | `1024` | Largest asset or import upload; larger uploads get `413` |
| `LOCALESS_FFMPEG_PATH` | `ffmpeg` on the `PATH` | ffmpeg binary for video thumbnails |

| Service | `LOCALESS_STORAGE_URL` |
|---------|------------------------|
| [AWS S3](#aws-s3) | `s3://<bucket>?region=<region>` |
| [Google Cloud Storage](#google-cloud-storage) | `gs://<bucket>` |
| [Cloudflare R2](#cloudflare-r2) | `https://<account id>.r2.cloudflarestorage.com/<bucket>` |

> **Buckets are new in 5.0.0 and not yet tested on the real services**, only against simulated ones. Try yours with a
> test installation first (upload, open, replace and delete a file), and keep a [backup](updates.md#backups) of the files. The
> folder on the server, the default, is not affected.

Files are always served by Localess, so **keep the bucket private**: nothing links to it. Use one bucket per install;
a folder inside a bucket is not supported. Never put credentials in the URL.

The server doesn't start with a URL in another form, or with a setting it doesn't know whose name begins with
`LOCALESS_STORAGE` (a typo would store the files on the server). With a bucket it can't reach it starts, and logs an error:
translations and published content don't need the files. [`localess check`](check.md) writes, reads, lists and deletes a
test file, and says which of them fails.

### AWS S3

```bash
LOCALESS_STORAGE_URL=s3://my-localess-files?region=eu-central-1
```

Without `region`, the AWS SDK's own is used (`AWS_REGION`, the profile).

Credentials come from where the AWS SDK looks: the role of the ECS task, EKS pod or EC2 instance (nothing to set), or
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. They need these permissions:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::my-localess-files" },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"],
      "Resource": "arn:aws:s3:::my-localess-files/*"
    }
  ]
}
```

Without `s3:ListBucket`, S3 answers `403` instead of `404` for a missing file, and Localess a `500`. Add a lifecycle
rule to the bucket that deletes **incomplete multipart uploads** after a day or more: a server stopped in the middle of
a large upload leaves parts behind, which are billed and not listed.

### Google Cloud Storage

```bash
LOCALESS_STORAGE_URL=gs://my-localess-files
```

Credentials are Google's Application Default Credentials: the service account of the Cloud Run service, GKE pod or
Compute Engine VM (nothing to set), or a key file named by `GOOGLE_APPLICATION_CREDENTIALS`, which Google Cloud
Translation uses too. Give that account the role **Storage Object User** (`roles/storage.objectUser`) on the bucket.

### Cloudflare R2

```bash
LOCALESS_STORAGE_URL=https://<account id>.r2.cloudflarestorage.com/my-localess-files
LOCALESS_R2_ACCESS_KEY_ID=…
LOCALESS_R2_SECRET_ACCESS_KEY=…
```

A bucket created in a jurisdiction has it in its address: `https://<account id>.eu.r2.cloudflarestorage.com/…`.

Create the credentials in the Cloudflare dashboard, R2 → Manage R2 API tokens, with the permission **Object Read &
Write** on this bucket only. R2 drops incomplete uploads by itself after 7 days.

Other S3-compatible services are not supported.

### Moving to another storage

The files have the same names everywhere (`spaces/{spaceId}/…`), so moving is a copy. Stop Localess, so that nothing is
uploaded meanwhile, copy, change the variables, start it and run `localess check`:

```bash
aws s3 sync /data/storage s3://my-localess-files                                                      # to AWS S3
gcloud storage rsync --recursive /data/storage gs://my-localess-files                                 # to Google Cloud Storage
aws s3 sync /data/storage s3://my-localess-files --endpoint-url https://<account id>.r2.cloudflarestorage.com   # to R2
```

## First administrator

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_ADMIN_EMAIL` | `admin@localess.local` | The email of the admin created (with the "Hello World" space) on first boot, while there are no users. Ignored once any user exists |
| `LOCALESS_ADMIN_PASSWORD` | generated | That admin's password, at least 6 characters. Unset: 24 random characters, printed in the log and written to `$LOCALESS_DATA_DIR/initial-admin-password` (deleted once changed). Either way it must be changed at the first sign-in. Ignored once any user exists |

`LOCALESS_ADMIN_PASSWORD` is also where `admin:create` reads its password from, if set (that admin, too, changes it at
the first sign-in). Blank values count as unset. See [The first administrator](overview.md#the-first-administrator).

## Sign-in

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_LOGIN_MESSAGE` | `''` | Text shown on the login page |
| `LOCALESS_LOGIN_RATE_LIMIT` | `10` | Login and password-reset attempts per client IP per minute |

Per email address (fixed, in memory per instance): 10 sign-ins in 15 minutes from one client IP, and 100 from all IPs
together. Past either, the email is refused (429, the right password too) until the 15 minutes are over: a guesser on
one address locks only that address out, while the owner's own browser keeps its own count. A sign-in is counted when it
starts, before the password is checked, so parallel attempts can't get past the limit; a successful sign-in starts the
counts of that email again (from that client, and from all together). At most 3 reset emails per address an hour. All
of them count emails without an account the same way, and a completed password reset clears them all, from every
client.

The 100 from all IPs together is the one way left to lock an account out: someone with many addresses who knows the
email. The owner then gets back in with a reset link (by email, or from an admin), or after the 15 minutes.

Sign-in is by email and password. Google and Microsoft sign-in were removed from the community edition in 5.0.0
([Social login](../roadmap/social-login.md)); a user added without a password gets one from a reset link (Admin → Users
→ ⋮ → Copy password reset link, or "Forgot password?" with SMTP). Sessions are an HttpOnly cookie with a 30-day sliding
expiry; role changes apply on the user's next request.

## Password reset email

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_SMTP_URL` | – | `smtp://user:pass@host:587` or `smtps://user:pass@host:465`. Enables "forgot password" emails. Needs `LOCALESS_PUBLIC_URL` |
| `LOCALESS_SMTP_FROM` | `Localess <no-reply@localhost>` | Sender address |

Without SMTP, users cannot reset their own password; an admin uses **Admin → Users → Copy password
reset link** and passes the link on.

The "forgot password" form answers at once with the same `204` for every email, with an account or not: the lookup and
the email run in the background, so neither the time it takes nor an SMTP failure tells which emails have accounts. A
failed send is only logged (`Password reset email to user <id> failed: …`): check the log when a user says no email
came.

## Integrations: environment or Admin → Settings

DeepL, Google Cloud Translation and Unsplash can be connected two ways:

- **In the app:** an admin opens **Admin → Settings → Integrations**, pastes the key and clicks **Test & enable**.
  Nothing to restart. Use this when you don't manage the server's environment.
- **In the environment:** set the variables below. The integration is then **locked**: its card in Admin → Settings
  shows "Server configuration" with the variable's name and can't be changed there. Change the variable and restart.

The environment always wins. When a lock variable is set, all of that integration's values come from the environment,
never mixed with values saved in the app. Removing the variable later (and restarting) hands the integration back to a
key saved in the app, if there is one.

| Integration | Lock variable | Other variables |
|-------------|---------------|-----------------|
| DeepL | `DEEPL_API_KEY` | `LOCALESS_DEEPL_API_URL` (DeepL's API origin, for proxies; picked from the key when unset) |
| Google Cloud Translation | `GOOGLE_CLOUD_PROJECT` | `LOCALESS_GOOGLE_TRANSLATE_LOCATION` (default `global`). Credentials via Application Default Credentials, e.g. `GOOGLE_APPLICATION_CREDENTIALS` pointing at a service-account key. In the app, paste the service-account key file instead |
| Unsplash | `UNSPLASH_API_KEY` | `LOCALESS_UNSPLASH_API_URL` (default `https://api.unsplash.com`) |

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_TRANSLATE_PRIMARY` | – | `deepl` or `google`: the provider tried first when both are connected. Locks the choice in the app. Unset: the admin's choice, else DeepL |
| `LOCALESS_TRANSLATE_PROVIDER` | – | `stub` echoes the input back — for development only |
| `LOCALESS_SECRET_KEY` | – | At least 32 characters. Encrypts the keys saved in the app (integration keys, webhook secrets and header values). Unset: generated once into `$LOCALESS_DATA_DIR/secret.key` |
| `LOCALESS_SECRET_KEY_PREVIOUS` | – | Keys from before a rotation, comma-separated, each at least 32 characters: they still decrypt what they encrypted, never encrypt. See [Rotating the secret key](updates.md#rotating-the-secret-key) |

**Machine translation with two providers:** a language pair the primary supports goes to the primary, any other pair to
the other provider. When the primary fails on its key, its quota or the network, the request is retried on the other.
The Translate buttons only appear for locales a connected provider supports. With no provider, using a Translate action
answers `412 Precondition Failed` and the UI asks the user to have an admin connect one.

### Keys saved in the app

The integration keys of Admin → Settings → Integrations, and each webhook's signing secret and custom header values
([Webhooks](../webhooks.md#storage)).

- They are encrypted in the database (AES-256-GCM) with `LOCALESS_SECRET_KEY`, or the generated `secret.key`, and are
  never shown again: the app shows only an integration key's last 4 characters, and a webhook header's name. To change
  one, replace it.
- This protects them in a database dump or backup. It does not protect them from someone who controls the server, who
  can read the secret as they could read a `.env` file.
- **Keep the data directory persistent** (the `/data` volume in Docker) and **back up `secret.key` apart from the
  database**, for example in a password manager. Several instances sharing one database need the same secret: set
  `LOCALESS_SECRET_KEY` on all of them.
- If the secret is lost or changes, only the saved keys are affected: integration cards say the key can't be read, and
  an admin enters it again; a webhook's deliveries fail as `secret` (nothing is sent) until it gets a new secret or its
  headers are entered again. Everything else keeps working.
- If the data directory isn't writable and `LOCALESS_SECRET_KEY` is unset, the server still starts; integrations from
  the environment work, and saving a key in the app (an integration key, a webhook secret or header value) is refused
  with the reason.
- **Rotation:** each encrypted value names the key that encrypted it (by a fingerprint, never the key), so a new key
  can take over while the old one still decrypts: `LOCALESS_SECRET_KEY_PREVIOUS`, or the later lines of `secret.key`.
  A server with previous keys moves every value to the current key at boot (`localess secret:reseal` by hand). The
  steps: [Rotating the secret key](updates.md#rotating-the-secret-key).

## Background tasks and webhooks

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOCALESS_TASK_WORKER` | `true` | Run background tasks (translation import, Translate Locale, reading asset metadata again after an upgrade) on this instance. Set `false` on API-only replicas |
| `LOCALESS_TASK_CONCURRENCY` | `1` | Tasks one instance runs at once (1–16); an import holds its file in memory, raise it only with the RAM. A space never runs two tasks at once |
| `LOCALESS_WEBHOOK_LOG_DAYS` | `30` | Days a webhook delivery log is kept; older ones are deleted every hour |
| `LOCALESS_WEBHOOK_ALLOW_INTERNAL` | `false` | Let webhooks call loopback/private addresses. Local development only — it disables SSRF protection |
| `LOCALESS_TEST_TEMPLATES` | `false` | Offer the test-only space templates (large generated data) — for development and e2e only; `pnpm dev` turns it on (`apps/server/dev.env`) |

The task queue is the `tasks` table: any instance with the worker on claims the oldest queued task,
one at a time. A running task with no heartbeat for 5 minutes (for example because the process was killed) is
marked as failed, not retried.

