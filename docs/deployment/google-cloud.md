# Google Cloud: Cloud Run, Cloud SQL and Cloud Storage

> Related: [Running in the Cloud](cloud.md) (read it first: modes, limits, checks) · [Configuration](configuration.md) · [Updates & Backups](updates.md)

You need `gcloud`, signed in as an owner of the project, and `openssl`. Set these once per shell:

```bash
PROJECT=<project id>
REGION=europe-west1
VERSION=<version>                                  # a release, e.g. the latest on GitHub
BUCKET=$PROJECT-localess-files
gcloud config set project $PROJECT
NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
SA=localess-run@$PROJECT.iam.gserviceaccount.com
URL=https://localess-$NUMBER.$REGION.run.app       # Cloud Run's address, known before the first deploy
```

## 1. Set up once

**APIs and the service account** Localess runs as:

```bash
gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com storage.googleapis.com
gcloud iam service-accounts create localess-run --display-name="Localess"
for role in roles/cloudsql.client roles/secretmanager.secretAccessor; do
  gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=$role --condition=None
done
```

**The bucket.** No key is needed: Cloud Run signs in as the service account.

```bash
gcloud storage buckets create gs://$BUCKET --location=$REGION --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member=serviceAccount:$SA --role=roles/storage.objectUser
```

**The database.** `--edition=ENTERPRISE` is needed for the small sizes:

```bash
gcloud sql instances create localess-db --database-version=POSTGRES_18 --edition=ENTERPRISE \
  --region=$REGION --tier=db-g1-small --storage-size=10 --backup-start-time=02:00
gcloud sql databases create localess --instance=localess-db
DB_PASSWORD=$(openssl rand -hex 24)
gcloud sql users create localess --instance=localess-db --password=$DB_PASSWORD
```

| Size | Memory | Connections | For |
|------|--------|-------------|-----|
| `db-f1-micro` | 0.6 GB | 25 | Trials. At most 2 containers |
| `db-g1-small` | 1.7 GB | 50 | Small installs |
| `db-custom-1-3840` | 3.75 GB, a CPU of its own | 100 | Production |

Google's SLA does not cover the first two.

**The secrets:**

```bash
printf 'postgres://localess:%s@localhost/localess?host=/cloudsql/%s:%s:localess-db' $DB_PASSWORD $PROJECT $REGION \
  | gcloud secrets create localess-database-url --data-file=-
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create localess-secret-key --data-file=-
gcloud secrets versions access latest --secret=localess-secret-key    # keep a copy outside Google Cloud
```

The connection goes through the socket Cloud Run mounts under `/cloudsql`. Keep `localhost` in the address: `host=`
replaces it, but without it Localess refuses the address as invalid.

## 2. Deploy

Both modes are the same command, except for `--min-instances`:

| Mode | `--min-instances` |
|------|-------------------|
| Always running | `1` |
| On request | `0` |

```bash
gcloud run deploy localess --image=ghcr.io/localess/localess:$VERSION --region=$REGION \
  --min-instances=0 --max-instances=2 --concurrency=500 \
  --cpu=1 --memory=2Gi --no-cpu-throttling --timeout=3600 --port=3000 --use-http2 \
  --service-account=$SA --add-cloudsql-instances=$PROJECT:$REGION:localess-db \
  --set-secrets=DATABASE_URL=localess-database-url:latest,LOCALESS_SECRET_KEY=localess-secret-key:latest \
  --set-env-vars=LOCALESS_STORAGE_URL=gs://$BUCKET,LOCALESS_PUBLIC_URL=$URL,LOCALESS_HTTP2=true,LOCALESS_UPLOAD_MAX_MB=500 \
  --allow-unauthenticated
```

- `--no-cpu-throttling` is needed in **both** modes: imports and other tasks, webhooks and mails run between requests, and
  Cloud Run otherwise stops the CPU there.
- `--timeout=3600` lets the live-update connection stay open for an hour, the most Cloud Run allows. The browser then
  connects again by itself.
- `--concurrency=500`: each open tab holds up to two connections, and Cloud Run starts another container when they
  reach the limit, 80 by default.
- `--use-http2` and `LOCALESS_HTTP2=true` belong together and allow files over 32 MiB; `--memory=2Gi` also holds the temp
  folder. See [Files over 32 MiB](#files-over-32-mib-http2) before you change one of them or `LOCALESS_UPLOAD_MAX_MB`.
- `--allow-unauthenticated` makes the address public. Localess checks its own users and tokens.
- For better availability Google recommends to pull the image through an
  [Artifact Registry remote repository](https://docs.cloud.google.com/artifact-registry/docs/repositories/remote-repo)
  instead of from GitHub directly.

Then [check the installation](cloud.md#check-the-installation). The first administrator's password is in the log:

```bash
gcloud run services logs read localess --region=$REGION --limit=100
```

## Files over 32 MiB: HTTP/2

Cloud Run limits an upload, and some downloads, to 32 MiB when it speaks HTTP/1 to the container, its default. Over HTTP/2
there is no limit. That takes two settings, which the command above has:

| Setting | Tells |
|---|---|
| `--use-http2` | Cloud Run to speak HTTP/2 to the container |
| `LOCALESS_HTTP2=true` | Localess to speak it too ([what else it changes](configuration.md#http2)) |

> **Always change both in one command.** With only one of them the deploy succeeds, but every request fails: the two sides
> speak different protocols.

For an installation that was deployed without them:

```bash
gcloud run services update localess --region=$REGION \
  --use-http2 --update-env-vars=LOCALESS_HTTP2=true,LOCALESS_UPLOAD_MAX_MB=500
```

And back to HTTP/1:

```bash
gcloud run services update localess --region=$REGION \
  --no-use-http2 --update-env-vars=LOCALESS_HTTP2=false,LOCALESS_UPLOAD_MAX_MB=31
```

**Check it:** the log says `(HTTP/2 only: LOCALESS_HTTP2)` after the address, and a file over 32 MiB uploads.

| What you see | Why |
|---|---|
| Every page fails right after a deploy | Only one of the two settings is on. Run one of the commands above |
| Uploads over 32 MiB fail with `413` | Both are off, or `LOCALESS_UPLOAD_MAX_MB` is lower than the file |
| The container restarts during a large upload | Not enough memory, see below |
| A health check you added never passes | Cloud Run's HTTP probes speak HTTP/1 only. Use a TCP probe, as Cloud Run does by default |

**Memory limits the size now.** An uploaded image or video is copied to the temp folder, which is memory on Cloud Run, and
one that does not fit stops the container. Give the container 1 GiB plus the size of the files uploaded at the same time;
for files of up to 1 GB, for example:

```bash
gcloud run services update localess --region=$REGION --memory=4Gi --update-env-vars=LOCALESS_UPLOAD_MAX_MB=1000
```

An upload may take 60 minutes at most (`--timeout`).

## On request

Cloud Run stops the container at most 15 minutes after its last request, and this time is billed. A Localess
tab counts as a request until it has been hidden for 5 minutes, or unused for 30: see
[what keeps it running](cloud.md#always-running-or-on-request). Cloud SQL runs, and is billed,
all the time.

Change the mode at any time:

```bash
gcloud run services update localess --region=$REGION --min-instances=1    # always running
gcloud run services update localess --region=$REGION --min-instances=0    # on request
```

## Operating

**Report of the install** (the [`check` command](check.md)), as a job with the same settings:

```bash
gcloud run jobs deploy localess-check --image=ghcr.io/localess/localess:$VERSION --region=$REGION \
  --command=node --args=server/dist/cli.js,check \
  --service-account=$SA --set-cloudsql-instances=$PROJECT:$REGION:localess-db \
  --set-secrets=DATABASE_URL=localess-database-url:latest,LOCALESS_SECRET_KEY=localess-secret-key:latest \
  --set-env-vars=LOCALESS_STORAGE_URL=gs://$BUCKET,LOCALESS_PUBLIC_URL=$URL \
  --max-retries=0 --execute-now --wait
```

**Upgrade.** [Back up](updates.md#backups) first, then:

```bash
gcloud sql backups create --instance=localess-db
gcloud run services update localess --region=$REGION --image=ghcr.io/localess/localess:<new version>
```

**Your own domain:** point it at the service, then set `LOCALESS_PUBLIC_URL` to it.
