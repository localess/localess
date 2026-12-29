# Running in Production

> Related: [Deployment Overview](overview.md) · [Running in the Cloud](cloud.md) · [Docker](docker.md) · [Configuration](configuration.md) · [Updates & Backups](updates.md) · [CDN Caching](../cdn-caching.md)

The server is ready to sit behind ordinary web infrastructure. What a public install should add:

## TLS and a reverse proxy

The server speaks plain HTTP/1.1 (or [HTTP/2](configuration.md#http2), for Cloud Run). Between the browser and the proxy,
offer HTTP/2: over HTTP/1 a browser opens about 6 connections per site, and each open Localess tab holds up to two. Put a TLS-terminating reverse proxy (nginx, Caddy, Traefik, a cloud
load balancer) in front and:

- Set `LOCALESS_PUBLIC_URL` to the public `https://` origin. Password reset links are built from it.
- Forward `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`, so session cookies get the
  `Secure` flag and the login rate limit sees real client IPs. The server believes these headers only
  from the proxies `LOCALESS_TRUST_PROXY` lists: by default `loopback,linklocal,uniquelocal`, a proxy on
  the same machine or a private network (Compose, Kubernetes, a proxy next to the server). It reads
  `X-Forwarded-For` from the right and stops at the first address that isn't a trusted proxy, so a
  client can't choose its address by sending the header itself, through the proxy or directly.
- A proxy on a public address (a cloud load balancer, or Cloudflare in front of the server with no
  proxy of your own) is not trusted by default: list its addresses or ranges in `LOCALESS_TRUST_PROXY`,
  or every visitor shares its address and its login rate limit. Trusting every proxy (`true`) is not
  offered.
- Do not buffer `/api/app/events` and `/api/app/spaces/<id>/events`: they are Server-Sent Events streams that keep the admin UI live.
  (nginx: `proxy_buffering off;` and a long `proxy_read_timeout` for that location.)
- Allow request bodies up to `LOCALESS_UPLOAD_MAX_MB` (default 1024 MB) on the upload routes, or
  lower that variable to match your proxy.
- The server sends `Strict-Transport-Security: max-age=31536000` on every response it sees as HTTPS, so
  `X-Forwarded-Proto: https` from a trusted proxy is what turns it on. It covers this host only (no
  `includeSubDomains`, no `preload`); add those at the proxy if the whole domain is HTTPS. Once a browser has seen the
  header it refuses plain HTTP to the host for a year, so serve the install over HTTPS before you rely on it.

## A CDN in front of `/api/cdn/v1`

The Firebase-era install got Google's CDN for free; a self-hosted one has none. Every request to
the public API, including image transformations, reaches the server unless something caches it.

The API already sends CDN-ready `Cache-Control` headers and uses versioned (`cv`) URLs, so any CDN or
caching proxy (Cloudflare, Fastly, CloudFront, nginx `proxy_cache`, Varnish) can cache `/api/cdn/**`
by full URL including the query string, and the legacy CDN path `/api/v1/**` (asset URLs and SDKs from before
5.0.0) the same way. Do **not** cache `/api/auth/**`, `/api/app/**` or `/api/config` — they are per-user and answer `no-store` — nor
`/api/management/**`, which answers `no-store` too. The CDN API answers `Access-Control-Allow-Origin: *` on every
response and does not vary on `Origin`, so the CDN needs no rule for `Origin` or CORS headers. How the headers and redirects work: [CDN Caching](../cdn-caching.md).

Image transforms (`?w=`, `?f=`, …) run in the request and are not stored on the server: every combination of
parameters is its own URL, and storing them would let anyone who sees one image URL fill the disk. The CDN is what keeps
a transform from running twice; without one, each browser's first request for a URL runs sharp. Each instance runs as
many transforms at once as it has CPUs (at least 2) and lets 64 more wait; beyond that a request answers `503` with
`Retry-After: 5` and `Cache-Control: no-store`, so the CDN asks again instead of keeping the refusal.

## Telling environments apart

Give each installation a label, so nobody edits production thinking it is test: `LOCALESS_INSTANCE_NAME=Production`
with `LOCALESS_INSTANCE_COLOR=destructive`, `LOCALESS_INSTANCE_NAME=Test` with `secondary`
([configuration](configuration.md#instance-label)). The label is part of the deployment, so restoring a production
backup into test keeps the test label.

## Backups

Two things hold all state: **Postgres** and the **files** (`/data/storage` in Docker, or the bucket).
Back up both, together. See [Updates & Backups](updates.md#backups).

## Several instances

One instance is the default and is enough for most installs. The design allows more:

- **Database:** all instances must share one Postgres (`DATABASE_URL`) — never the embedded one.
  Migrations are advisory-locked, change events and token-cache invalidation travel through Postgres
  `LISTEN`/`NOTIFY`, so no extra
  infrastructure (Redis, a queue) is needed.
- **Storage:** a bucket on [AWS S3, Google Cloud Storage or Cloudflare R2](configuration.md#storage), the same for every
  instance. Without one, every instance must mount the same folder instead (NFS or another shared
  filesystem).
- **Secret key:** set `LOCALESS_SECRET_KEY`, the same on every instance. Unset, each one generates its own in its data
  directory and can't read what another has encrypted.
- **Background work** (clean-ups, reading asset metadata again after an upgrade) needs no setting: each job runs on one
  instance at a time, and another takes over when that one stops. `SELECT * FROM background_jobs` shows when each last ran, and
  why it failed.
- **Sessions** are stored in Postgres, so no sticky sessions are needed — except that each SSE
  connection naturally stays on the instance that opened it.
- **The first admin** is created by one instance only, even when several start together on an empty database (the
  check and the insert run under an advisory lock; the others boot on). With a generated password, the banner is in
  that instance's log and `initial-admin-password` in its data directory.

## Without a persistent disk

On a platform whose containers have no lasting disk (Cloud Run, ECS on Fargate), nothing in `LOCALESS_DATA_DIR` needs
to survive a restart once these three are set (step by step: [Running in the Cloud](cloud.md)):

- `DATABASE_URL`: an external Postgres (18 or later, a database in UTF8),
- `LOCALESS_STORAGE_URL`: a [bucket](configuration.md#storage),
- `LOCALESS_SECRET_KEY`: otherwise a new key is generated at each start, and the keys saved in the app can't be read.

The generated password of the first admin is written there too, but is also in the log. Two things still need care:

- **Temporary space.** With a bucket, a video's thumbnail and reading a file's metadata work on a copy in the
  system's temp folder. It needs room for the largest upload (`LOCALESS_UPLOAD_MAX_MB`); on Cloud Run that folder is
  memory.
- **Background work.** An import from Firebase, webhooks, mails and reading asset metadata again run between requests. A platform that stops the CPU when no request is open
  (Cloud Run's default) stalls them: keep the CPU always allocated. With no instance running all the time, keep Localess
  open until they are done: see [Always running, or on request](cloud.md#always-running-or-on-request).

## Email and sign-in

Configure SMTP (`LOCALESS_SMTP_URL`, together with `LOCALESS_PUBLIC_URL`: the server won't start with SMTP alone) if
users should reset their own passwords, and remove
`LOCALESS_ADMIN_EMAIL` / `LOCALESS_ADMIN_PASSWORD` after the first boot (the password stops working once the admin has
changed it at first sign-in, but it should not linger in the container's configuration). If your logs are shipped
elsewhere, the generated first-admin password is in them until it is changed: sign in soon after the first start. See
[Configuration](configuration.md#sign-in).
