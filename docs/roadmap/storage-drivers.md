# Storage drivers: local disk, AWS S3, Google Cloud Storage, Cloudflare R2

> Status: built for 5.0.0 (2026-12-17), merged into `dev` (2026-12-22). Left until we have access to real buckets: [one run](#tests) on each service (not a condition for 5.0.0, decided 2026-12-23; the docs say so). Related: [Configuration](../deployment/configuration.md#storage) ·
> [Production: several instances](../deployment/production.md#several-instances) ·
> [Backups](../deployment/updates.md#backups) · [Assets](../features/spaces/assets.md) ·
> [CDN caching](../cdn-caching.md) · [Firebase migration plan](firebase-to-nestjs-postgres.md) (open decision 1)

Every binary (asset originals, their thumbnails and previews, task archives) goes through one interface,
`StorageDriver` (`apps/server/src/infra/storage/storage.driver.ts`). A folder on the server's disk was its only
implementation: an install on a platform without a persistent disk could not keep its files, and several instances
needed a shared filesystem (NFS). This page is why the other drivers are as they are; how to set them up is in
[Configuration](../deployment/configuration.md#storage).

## Decided

- **Local disk stays the default.** An install that sets nothing keeps working, with its files where they are.
- **One URL names the bucket**: `LOCALESS_STORAGE_URL`, as `DATABASE_URL` names the database (decided 2026-12-17). The
  service, the bucket, and the region or R2 account are in it, so a bucket can't be set and its type forgotten. One form
  per service (`parseStorageUrl`), as AWS alone has several. An unknown `LOCALESS_STORAGE…` variable stops the server: a
  typo would otherwise mean the local disk, and lost files on a container without a lasting one.
- **Local disk, `s3` (AWS), `gcs` and `r2` (Cloudflare).** No other S3-compatible service for now (decided
  2026-12-17): each has its own gaps in the API, and none would be tested.
- **`r2` uses the same driver as `s3`**, with its own settings. R2 has no other API for this: a token limited to one
  bucket [only works with its S3 API](https://developers.cloudflare.com/r2/platform/troubleshooting/).
- **`gcs`: a driver of its own**, on Google's client, not GCS's S3-compatible API. That API needs long-lived
  [HMAC keys](https://docs.cloud.google.com/storage/docs/aws-simple-migration), so an install on Cloud Run or GKE could
  not use its service account, and it has
  [its own limits on streamed uploads](https://docs.cloud.google.com/storage/docs/interoperability).
- **Files are served by Localess**, from a private bucket. No redirect to a signed URL: URLs, caching, range requests
  and the image transforms stay as they are. An asset response is cached for up to a year and a signed link expires, so
  a redirect would need its own caching rules. It can come later for large videos.
- **One storage per install, from environment variables**, not from Admin → Settings. Switching it in the UI would make
  every stored file seem to disappear.
- **No migration tool.** The keys are the same in every driver (`spaces/{spaceId}/assets/{assetId}/{original_name}`), so
  an install moves with `aws s3 sync` or `gcloud storage rsync`.
- **One bucket per install.** No key prefix to share a bucket; it can be added later without moving anything.
- **The server starts without its bucket**, with an error in the log: translations and published content don't need it.
- **Its own branch and pull request** (`feat/storage-drivers`), merged into `dev` on 2026-12-22.

## Credentials

**`s3` and `gcs` have no credential variable.** Each client finds them in its standard places, and the role of the
machine needs no stored key at all. **`r2` has two** (`LOCALESS_R2_ACCESS_KEY_ID`, `LOCALESS_R2_SECRET_ACCESS_KEY`):
Cloudflare has no such standard place, and borrowing `AWS_ACCESS_KEY_ID` for it would be a trap.

## Work

### 1. The interface ✅

- **`move` and `sizeOfPrefix` are gone.** Nothing called them.
- **A file is opened once.** `open(key, range?)` replaces `createReadStream`: a promise of the stream and the object's
  size, or `undefined` when it is missing (`read` answers `undefined` too). Delivery asked `stat` first, two round trips
  per file on a bucket; it now takes the size from the asset row (`stat` only for a row without one) and knows the file
  is there before it sends headers, so a missing one stays a `404` and not a broken `200`.
- **A `304` answers from the row**, without storage. A changed behaviour: a client that revalidates a file deleted by
  hand from storage gets `304` where it got `404`.
- **`HEAD` doesn't read the file.** Fastify answers it with the `GET` handler and read the whole object to drop it.
- **Keys are checked the same way for every driver** (`storage-key.ts`), and a prefix must end with `/`.
- **Imports read a local file.** `openZip` takes a path, and the import runs inside `withLocalFile`
  (`ImportFileService.read`), as exiftool and ffmpeg do: a zip is read with many small ranges, each one a request on a
  bucket. With a bucket the temp folder needs room for the archive. A file that can't be read is reported as such, not
  as "not a Localess export file".

### 2. Contract tests ✅

`apps/server/test/storage-driver-contract.ts`: what every driver does, called by each driver's own test with its
storage. Put (buffer, stream, empty, larger than one part), the md5 of what was stored, open (whole, range, missing),
overwrite, delete, `deletePrefix` (more than 1,000 objects; `spaces/a/` leaves `spaces/ab/` alone), a source that fails
midway stores nothing, many readers that stop early don't block the next one, and the keys and prefixes it refuses.

### 3. `s3` and `r2` ✅

`s3-storage.driver.ts`, on `@aws-sdk/client-s3`, with the settings of each service in `awsClient` and `r2Client`.

- **Uploads go through `Upload`** (`@aws-sdk/lib-storage`): an upload's size isn't known up front. It sends parts of
  5 MB, four at a time, so about 20 MB are in memory. All parts but the last have one size, which R2 requires.
- **A failed upload is aborted**, so no parts stay behind (they are billed and not listed). The docs also recommend a
  lifecycle rule on AWS, for a server killed midway; R2 has one by default.
- **The md5 is computed by the server** while streaming (`meter.ts`): the ETag of a multipart upload is not an md5.
- **A missing bucket is an error, not a missing file.** Both are a `404`, on GCS too. Only a `HEAD` on S3 can't tell
  them apart, as its answer has no body; nothing relies on it alone.
- **`deletePrefix`** lists and deletes in batches of 1,000, and fails when any single delete failed (the answer is a `200`
  with errors inside), so `StorageSweeperService` tries again.
- **1,000 connections at once, not the client's 50.** A file being served holds one for as long as its client reads:
  50 slow downloads would have blocked everybody else.
- **R2: checksums only where S3 requires one** (`WHEN_REQUIRED`), as the client's default adds AWS's newer ones to
  every request.

### 4. `gcs` ✅

`gcs-storage.driver.ts`, on `@google-cloud/storage`, with Application Default Credentials.

- **Uploads are resumable, in chunks of 8 MB**, each kept in memory until it is accepted, and sent again when a request
  fails. The service checks the whole against a checksum.
- **Downloads with `decompress: false`**: the stored bytes, so `content-length` and ranges are right.
- **`deletePrefix`** deletes one object per request, 20 at a time: GCS has no batch delete in this client.

### 5. Around the drivers ✅

- Each client is loaded (`import()`) only when its storage is selected (`create-storage-driver.ts`). They add about
  20 MB (`s3`, `r2`) and 17 MB (`gcs`) to the image.
- `localess check` writes, reads back, lists and deletes a test file, names the storage, and says which step failed.
- Once the server listens it logs where the files are, or an error when they can't be read (`report-storage.ts`).

## Tests

The contract suite runs for every driver with no Docker and no network: `test/fake-s3.ts` and `test/fake-gcs.ts` are
small servers in the test process that hold a bucket in memory and refuse what the service refuses (parts of unequal
size on R2, a wrong checksum, a chunk out of order, more than 1,000 keys). `test/bucket-app.test.ts` runs the whole app
on one. They only know the rules written into them, so they don't prove credentials, permissions or a service's own
limits.

**Not run yet, for lack of access:** the same suite, once by hand, against a real bucket on AWS, on GCS and on R2. It
works in a folder of its own (`localess-test-…/`) and removes it. After a run that passes, take that service out of the
notes in [Configuration](../deployment/configuration.md#storage) and [Updates](../deployment/updates.md#upgrade-notes):

```bash
LOCALESS_TEST_REAL_BUCKET=true LOCALESS_STORAGE_URL='s3://<bucket>?region=<region>' \
  pnpm server:test test/real-bucket.test.ts
```

## What it makes possible

With an external Postgres, a bucket and `LOCALESS_SECRET_KEY`, nothing in the data directory needs to persist, so the
container can run without a volume, and several instances need no shared disk. Checked on 2026-12-17 with the e2e tests
of assets, imports, exports and the critical path on the S3 stand-in and an external Postgres: the data directory held
`secret.key` and nothing else. See [Production](../deployment/production.md#without-a-persistent-disk).

## Left out

- **Other S3-compatible services** (MinIO, SeaweedFS, Backblaze B2, …), see above.
- **Azure Blob Storage.** Nobody has asked for it; it would be one more driver that passes the same suite.
- **Direct browser uploads to the bucket** (presigned): uploads go through the server, which reads size, duration and
  orientation from the file.
