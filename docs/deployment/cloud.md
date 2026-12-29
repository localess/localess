# Running in the Cloud

> Related: [Google Cloud](google-cloud.md) · [AWS](aws.md) · [Cloudflare](cloudflare.md) · [Configuration](configuration.md) · [Production](production.md) · [Updates & Backups](updates.md)

Localess as one container on a cloud's container service, with a managed Postgres and the files in a bucket. One guide
per cloud:

| Guide | Container | Database | Files |
|-------|-----------|----------|-------|
| [Google Cloud](google-cloud.md) | Cloud Run | Cloud SQL | Cloud Storage |
| [AWS](aws.md) | ECS Express Mode (Fargate) | RDS | S3 |
| [Cloudflare](cloudflare.md) | Containers, behind a Worker | A Postgres elsewhere (Neon, PlanetScale, …) | R2 |

> **These guides have not been run end to end on the real clouds yet.** The database addresses, and the Cloudflare
> Worker with the real image, were tested locally; the commands follow the clouds' documentation of December 2026.
> [Buckets](configuration.md#storage) are not yet tested on the real services either. Try it with a test installation
> first, and [check it](#check-the-installation).

## Always running, or on request

- **Always running:** one container is up all the time. Every page opens at once, background tasks always finish. You
  pay for every hour.
- **On request:** the first request starts the container, and it stops some time after the last one. You pay for the time
  it runs. The first page after a pause takes a few seconds longer.

| | Always running | On request |
|---|---|---|
| Google Cloud | Yes | Yes |
| AWS | Yes | [**No**](aws.md#on-request), only on a [schedule](aws.md#on-a-schedule) |
| Cloudflare | Nearly: restarted within 5 minutes when Cloudflare stops it | Yes |

The database is billed all the time in either mode, unless its provider can pause it.

**What keeps an on-request container running:**

- **A Localess tab someone may be using.** It holds a connection for live updates. A tab that is hidden (another tab
  in front, the window minimised) disconnects after 5 minutes, and one that is shown but not used (no mouse, touch or keyboard) after 30. It catches up as soon as it is shown or used again; until then it may show old data.
- **A running import, or a Translate Locale.** The tab of the user who started it stays connected until it ends, used or not. Translate Locale is run by
  that tab, so it ends when the tab is closed.
- **Your sites.** A CDN API request that no cache answers starts the container. Put
  [a CDN in front of `/api/cdn/v1`](production.md#a-cdn-in-front-of-apicdnv1).
- **Uptime monitors** that call it.

**What stops with it:** imports and other tasks run in the background. Keep the tab open until they are done (it may be
hidden; for an import from Firebase, keep its dialog open too); a task cut off by a stop is marked as failed and has to
be started again. The hourly clean-ups also run at each start, so they need no
running container.

**Which one:** on request for test installations and small teams; always running when sites read content without a CDN in
between, or when people work in Localess all day.

## Limits per platform

As documented by the clouds in December 2026. The largest file is the one that matters most.

| | Google Cloud Run | AWS ECS Express Mode | Cloudflare Containers |
|---|---|---|---|
| Largest upload | No limit [with HTTP/2](google-cloud.md#files-over-32-mib-http2), as in the guide; otherwise **32 MiB** | No limit documented | **100 MB** (Free and Pro plan), **200 MB** (Business), up to 5 GB (Enterprise) |
| Largest download | No limit with HTTP/2; otherwise 32 MiB, unless it is streamed | No limit documented | No limit |
| Longest request | 60 minutes | No limit, but closed after 60 seconds without data | No limit while the browser stays connected |
| Temp folder | **The container's memory** | Disk: 20 GiB, up to 200 GiB | Disk: 6 GB in the guide, up to 40 GB; the image (1.5 GB) counts |
| Largest container | 8 vCPU, 32 GiB | 32 vCPU, 244 GB | 8 vCPU, 24 GiB |
| Requests at once, per container | 1,000 (80 unless set) | No limit documented | No limit documented |
| Starts on request | Yes | [No](aws.md#on-request) | Yes |
| May stop the container by itself | On request: when idle | Rarely, for maintenance | At any time |
| Postgres of its own | Cloud SQL | RDS | [No](cloudflare.md#hyperdrive) |

Sources: [Cloud Run](https://docs.cloud.google.com/run/quotas),
[load balancer](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-limits.html) and
[Fargate](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-tasks-services.html),
[Workers](https://developers.cloudflare.com/workers/platform/limits/) and
[Containers](https://developers.cloudflare.com/containers/platform-details/limits/).

**Localess' own limits**, the same everywhere:

| | Limit |
|---|---|
| One uploaded file | `LOCALESS_UPLOAD_MAX_MB`, 1024 (1 GiB) unless set |
| Import of one locale as JSON | 50 MiB |
| Body of any other API request, such as a schema push | 5 MiB |

### Large files

Localess streams uploads and downloads, so their size does not have to fit into memory. Three things limit them:

- **The service in front**, as in the table. Set `LOCALESS_UPLOAD_MAX_MB` a little below its limit, so that Localess
  refuses a larger file itself, with a message.
- **The temp folder.** With a bucket, Localess copies an uploaded image or video there to read its size and duration, and
  a video again to make a thumbnail. Several at once add up. Where the temp folder is memory (Cloud Run), a file larger
  than the free memory stops the container. On a full disk the file is kept, without that information.
- **Time.** An upload is answered after that copy. On AWS, a copy that takes over 60 seconds makes the browser report an
  error, although the file may have been saved.

**Why 32 MiB on Cloud Run:** browsers already use HTTP/2 up to Google's servers, but Cloud Run passes requests on to the
container as HTTP/1 unless told otherwise, and its size limit applies to that last step. With HTTP/2 there is none. Both
sides have to be told, Cloud Run with `--use-http2` and Localess with `LOCALESS_HTTP2=true`: see
[Files over 32 MiB](google-cloud.md#files-over-32-mib-http2).

### Open tabs

Each open Localess tab holds up to two connections for live updates, until it has been [hidden or unused](#always-running-or-on-request) for a while. Only Cloud Run counts them: 80 at once by default,
about 40 tabs, so its guide sets a higher number.

## Settings every guide uses

The container's disk is lost with it, so three settings are required (see
[Without a persistent disk](production.md#without-a-persistent-disk)):

| Variable | Value |
|----------|-------|
| `DATABASE_URL` | Postgres 18 or later, a database in UTF8. Connect **directly**, not through a connection pooler: live updates use `LISTEN`, which needs a connection of its own |
| `LOCALESS_STORAGE_URL` | The [bucket](configuration.md#storage) |
| `LOCALESS_SECRET_KEY` | At least 32 characters, e.g. from `openssl rand -hex 32`. Keep a copy outside the cloud: without it, the keys saved in the app can't be read |

And `LOCALESS_PUBLIC_URL`, the address users open.

**Size:** 1 vCPU and 2 GiB of memory. Localess needs about 150 MB when idle; the rest is for image transforms, imports,
and the temporary copies of videos where the temp folder is memory (Cloud Run).

**Database connections:** each container opens up to 10. During an update two containers run side by side.

Migrations run when the container starts, so there is no separate step for them.

### `DATABASE_URL` with encryption

| Database | Add to `DATABASE_URL` |
|----------|-----------------------|
| With a certificate from a public authority (Neon, PlanetScale) | `?sslmode=verify-full` |
| With the provider's own authority (RDS), its certificate file in the image | `?sslmode=verify-full&sslrootcert=/path/to/bundle.pem` |
| The same without the file: encrypted, but the server's identity is not checked | `?sslmode=no-verify` |

`sslmode=require` checks the certificate as well, so it fails with a provider's own authority. A special character in the
password must be URL-encoded; `openssl rand -hex 24` makes one without any.

## Check the installation

With `URL` set to the public address:

```bash
curl -s $URL/api/health                                        # {"status":"ok"}
curl -sI $URL/api/health | grep -i strict-transport-security   # must print a line
```

No `Strict-Transport-Security` line means that Localess doesn't trust the proxy in front of it: sign-in cookies are not
marked `Secure`, and all visitors share one sign-in limit. Add the proxy's address to
[`LOCALESS_TRUST_PROXY`](configuration.md#server).

Then sign in with the [first administrator](overview.md#the-first-administrator) (the generated password is in the
container's log), and upload, open, replace and delete a file, one of them as large as you will need.
