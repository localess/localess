# Localess server

Self-hosted backend replacing Firebase: NestJS 12 on Fastify, Postgres via Drizzle, session auth.
It also serves the Angular build, so the whole app runs on one port. Migration plan and status:
[docs/roadmap/firebase-to-nestjs-postgres.md](../../docs/roadmap/firebase-to-nestjs-postgres.md).

## Commands

Run inside `apps/server` (or from the root with `pnpm --filter @localess/server <script>`):

```bash
pnpm build        # tsc → dist/
pnpm start        # node dist/main.js
pnpm dev          # watch: SWC → dist-dev/, node --watch restarts, tsc --noEmit --watch type-checks; loads dev.env, then .env
pnpm test         # vitest (starts a throwaway embedded Postgres)
pnpm lint         # ESLint, type-aware (eslint.config.js); pnpm lint:fix applies the fixes it can
pnpm db:generate  # drizzle-kit: SQL migration from src/infra/database/schema.ts changes (commit the output)
pnpm db:regenerate  # before the first release: rewrite 0000_init.sql + 0001_locales.sql in place, seed kept
pnpm db:release     # when tagging a release: record the shipped migrations in drizzle/released.json (never edited again)
pnpm cli db:migrate
pnpm cli check
LOCALESS_ADMIN_PASSWORD=… pnpm cli admin:create --email admin@example.com [--name "Admin"]
pnpm cli secret:rotate   # a new secret key in secret.key (with LOCALESS_SECRET_KEY: prints the steps)
pnpm cli secret:reseal   # every sealed value moved to the current key (also done at boot with previous keys)
```

From the repo root: `pnpm dev` (server + web), `pnpm server:dev`, `pnpm server:test`, `pnpm server:build`, `pnpm lint`
(web, server, shared and e2e).

`dev` compiles with SWC for fast restarts, so every type referenced in a decorated signature (constructor
injection, `@Body()` parameters) must be imported with `type` (`import { DATABASE, type Database }`);
`isolatedModules` makes `tsc` report the ones that aren't (TS1272).

On every boot the server applies pending migrations (under a Postgres advisory lock, so several
instances can start at once). `drizzle/0000_init.sql` is the schema of 5.0.0 and `drizzle/0001_locales.sql` seeds `locales`; every later
schema change is a migration of its own after them. A new database gets them all on its first boot (or
`pnpm localess db:migrate`). A released migration never changes: tagging a release runs `pnpm db:release`, which records the shipped migrations
with a hash of their SQL in `drizzle/released.json`; from then on `released-migrations.test.ts` fails if one is
edited, removed or reordered, and `db:regenerate` refuses to run. Without `DATABASE_URL` it starts an embedded Postgres in
`$LOCALESS_DATA_DIR/pgdata`.

## Layout

```
src/
  main.ts · cli.ts · app.module.ts · app.factory.ts
  infra/        config, database (Drizzle schema, migrations, embedded Postgres), storage, secrets,
                events (pg_notify; served as SSE by modules/events), static (SPA), health, http (App API helpers; v1/ public API plumbing)
  auth/         sign-in, layered like a module (controllers/, services/, repositories/, utils/): sessions,
                password reset, the guard and decorators, ApiTokenModule (v1 token check)
  shared/       SharedModule (global): mail, webhook delivery; transformers, data rules, shared utils
  modules/      independent features, a folder per layer inside (controllers/, services/, repositories/,
                utils/, workers/: docs/server/architecture.md) — spaces (+ locales, environments, API
                tokens), integrations, schemas (+ OpenAPI), contents, translations, assets, webhooks,
                plugins, users (+ me, first admin),
                firebase-import, events (the SSE change stream)
  cli/          commands, check
```

Domain types, role lists and validators come from `@localess/shared` (`packages/shared`). A feature
module imports `ApiTokenModule` when it has a CDN or Management controller and no other feature module (a space it needs
is read with its own query); infrastructure modules (database, storage, events) and `SharedModule` are global.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `LOCALESS_HTTP2` | `false` | Speak unencrypted HTTP/2 (h2c) instead of HTTP/1; for Cloud Run with `--use-http2` ([Configuration](../../docs/deployment/configuration.md#http2)) |
| `DATABASE_URL` | – | External Postgres, 18 or later, database in UTF8 (refused at boot otherwise). Unset → embedded Postgres |
| `LOCALESS_DATA_DIR` | `.data` in the repo root | Root of local state: embedded Postgres (`pgdata`) and default file storage (`storage`) |
| `LOCALESS_EMBEDDED_PG_PORT` | `5433` | Port of the embedded Postgres (127.0.0.1 only) |
| `LOCALESS_STORAGE_URL` | – | Bucket for uploaded files, their platform thumbnails and previews: `s3://…`, `gs://…` or an R2 URL ([Configuration](../../docs/deployment/configuration.md#storage)). Unset → a folder |
| `LOCALESS_R2_ACCESS_KEY_ID` / `LOCALESS_R2_SECRET_ACCESS_KEY` | – | The S3 credentials of an R2 API token; required with an R2 bucket |
| `LOCALESS_STORAGE_DIR` | `$LOCALESS_DATA_DIR/storage` | That folder |
| `LOCALESS_FFMPEG_PATH` | `ffmpeg` on PATH | ffmpeg binary for video thumbnails |
| `LOCALESS_UPLOAD_MAX_MB` | `1024` | Largest asset upload |
| `DEEPL_API_KEY` | – | Machine translation via DeepL; locks DeepL in Admin → Settings → Integrations |
| `LOCALESS_DEEPL_API_URL` | picked from the key | DeepL's API origin (proxies, tests) |
| `GOOGLE_CLOUD_PROJECT` / `LOCALESS_GOOGLE_TRANSLATE_LOCATION` | – / `global` | Machine translation via Google Cloud Translation (credentials from ADC); locks Google there |
| `LOCALESS_TRANSLATE_PRIMARY` | – | `deepl` or `google`: tried first when both are connected |
| `LOCALESS_TRANSLATE_PROVIDER` | – | `stub` echoes inputs (development) |
| `UNSPLASH_API_KEY` | – | Enables the Unsplash asset picker; locks Unsplash there |
| `LOCALESS_UNSPLASH_API_URL` | `https://api.unsplash.com` | Unsplash's API origin (proxies, tests) |
| `LOCALESS_SECRET_KEY` | `$LOCALESS_DATA_DIR/secret.key` (generated) | Encrypts the keys saved in the app: integration keys, webhook secrets and header values (32+ characters) |
| `LOCALESS_SECRET_KEY_PREVIOUS` | – | Keys from before a rotation, comma-separated (32+ characters each): they still decrypt, never encrypt |
| `LOCALESS_WEBHOOK_ALLOW_INTERNAL` | `false` | Let webhooks reach private/loopback addresses (local development only) |
| `LOCALESS_WEBHOOK_LOG_DAYS` | `30` | Days a webhook delivery log is kept |
| `LOCALESS_TEST_TEMPLATES` | `false` | Test-only space templates (development and e2e; `pnpm dev` turns them on in `dev.env`) |
| `LOCALESS_STATIC_DIR` | `../web/dist/browser` (i.e. `apps/web/dist/browser`) | Angular build to serve; empty → API only |
| `LOCALESS_LOG_LEVEL` | `log` | `fatal`…`verbose`; `debug` includes the embedded Postgres log |
| `LOCALESS_PUBLIC_URL` | request origin | Public origin for reset links; required with `LOCALESS_SMTP_URL` |
| `LOCALESS_TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Proxies whose `X-Forwarded-*` are believed (IPs, CIDRs, those names, or `none`) |
| `LOCALESS_ADMIN_EMAIL` / `LOCALESS_ADMIN_PASSWORD` | `admin@localess.local` / generated | The first admin, created on boot while there are no users; a generated password is logged and written to `$LOCALESS_DATA_DIR/initial-admin-password`. Changed at the first sign-in |
| `LOCALESS_LOGIN_MESSAGE` | `''` | Message on the login page |
| `LOCALESS_INSTANCE_NAME` / `LOCALESS_INSTANCE_COLOR` | – / `primary` | Label that tells installations apart (sidebar, login page) and its color |
| `LOCALESS_LOGIN_RATE_LIMIT` | `10` | Login / reset attempts per client IP per minute (per email, fixed: 10 sign-ins per client IP and 100 in all per 15 minutes, 3 reset emails per hour) |
| `LOCALESS_SMTP_URL` / `LOCALESS_SMTP_FROM` | – | Enables password reset emails (needs `LOCALESS_PUBLIC_URL`); otherwise admins create reset links |

## Authentication

- Session cookie `localess_session` (HttpOnly, SameSite=Lax, Secure on https); only its SHA-256 is
  stored. 30-day sliding expiry. The role (`users`, and `space_members` on a route of a space) is read on every request.
- Every non-GET request authenticated by the cookie must send `X-Requested-With` (CSRF).
- Routes need a session unless `@Public()`; `@RequireRole(role | list)` from `src/auth/decorators.ts` names who gets
  in, with the lists of `packages/shared/src/roles.ts`, which the web's guards read too (docs/frontend-permissions.md).
  On a route of a space the role in that space counts; without any, it answers 404.

| Endpoint | |
|---|---|
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | Email + password session |
| `POST /api/auth/password-reset/request` · `…/confirm` | Reset by email (link → `/auth/reset/confirm?token=`) |
| `GET /api/config` | Runtime settings for the SPA (login message, integrations) |
| `PATCH /api/app/me` · `PUT /api/app/me/email` · `PUT /api/app/me/password` | Own profile |
| `GET/POST /api/app/users` · `GET/PATCH/DELETE /api/app/users/:id` · `PATCH …/:id/status` · `POST …/:id/password-reset-link` | User management |

## CDN API (`/api/cdn/v1`) and Management API (`/api/management/v1`)

The CDN API keeps the parameters, status codes, bodies and `Cache-Control` values of the former `publicv1`
function (and still answers on its old path `/api/v1`, deprecated), with `public`/`preview` tokens in `?token=`; the Management API (CLI, CI) takes a `management` token in
`Authorization: Bearer` and is never cached (see [docs/cdn-caching.md](../../docs/cdn-caching.md),
[docs/v1-api.md](../../docs/v1-api.md), [docs/auth-tokens.md](../../docs/auth-tokens.md)). Code: each feature's
`src/modules/<feature>/controllers/<feature>.cdn.controller.ts` / `<feature>.management.controller.ts`, the token guards in
`src/auth/guards/`, shared plumbing in `src/infra/http/v1/`.

- `cv`, draft and published separately: one for all documents of a space (`content_versions.changed_at`), one for the
  `/links` list and one per translation locale (the `built_at` of `content_link_snapshots` / `translation_snapshots`).
- Published snapshots are written on publish; drafts and the `/links` lists are built on the first request after a
  change dropped them.
- Assets stream from storage with `Range` support. Image transforms run in the request and are never stored (a CDN
  caches them); only the platform thumbnail and preview are kept, under `spaces/{s}/assets/{id}/renditions/`, and
  deleted with the asset. There is no CDN in front any more — put one (or a caching reverse proxy) in front for
  production; the headers are CDN-ready.
- CORS only on the CDN API (`/api/cdn/v1/**` and its legacy path `/api/v1/**`): `Access-Control-Allow-Origin: *` on every response, the same for every origin (`infra/http/v1/cdn-cors.ts`).

## App API (`/api/app`)

What the SPA used Firestore, Storage and the callables for. Session cookie + `X-Requested-With` on
writes; the roles on each route (`@RequireRole`, see `src/modules/*/controllers/*.controller.ts`). Responses
are the models of `@localess/shared`, with ISO timestamps and absent (not null) optional fields. Every response under
`/api/app`, `/api/auth` and `/api/config` is `Cache-Control: no-store` unless the route set its own (asset files);
over HTTPS every response carries HSTS (`infra/http/response-headers.ts`, see
[docs/frontend-architecture.md](../../docs/frontend-architecture.md#security-headers)).

| Area | Endpoints |
|---|---|
| Change events | `GET /api/app/events` (spaces, users) and `GET /api/app/spaces/:spaceId/events` (everything in the space, the space itself included; 404 for an unknown space) — SSE, `event: change`, `{ spaceId, entity, id, op }`; each user gets only events for entities they may read (`modules/events/utils/event-access.ts`, admins get all, an entity missing from its map reaches admins only) |
| Spaces | `/api/app/spaces` CRUD, `GET …/names` (every space the user has a role in, `SpaceSummary[]`, for the sidebar), `GET/POST …/:id/members`, `PUT/DELETE …/:id/members/:userId` (space admins), `GET …/templates` (admins), `GET …/:id/overview` (computed on request), `GET …/:id/locales` (paged), `GET …/:id/locales/names`, `POST/DELETE …/:id/locales[/:localeId]`, `POST …/:id/locales/:localeId/move`, `PUT …/:id/default-locale`, `GET …/:id/environments` (paged), `GET …/:id/environments/names`, `POST …/:id/environments`, `PUT/DELETE …/:id/environments/:environmentId`, `POST …/:id/environments/:environmentId/move`; `GET /api/app/locales` (read-only) |
| Import from Firebase (admin) | `POST /api/app/admin/firebase-import/spaces` (list a Firebase environment's spaces), `POST /api/app/admin/firebase-import` (start, 202), `GET …` (runs), `GET …/:id` (stages), `POST …/:id/cancel` |
| Schemas | `/api/app/spaces/:s/schemas` CRUD (`?type=`; `:schemaId` = UUID), `GET …/deprecated` (what still uses the deprecated schemas, fields and values), `GET …/:schemaId/usage`, `POST …/:schemaId/losses` (what new fields or enum values take off the website; writes nothing), `PUT …/:schemaId/name` (rename); a schema in use is neither renamed nor deleted (409); every route checks the space first |
| Contents | `/api/app/spaces/:s/contents` list (paged: folders first; `?parentId=` (absent: root), `?deep=`, `?kind=`, `?search=`; no `data`), `GET …/folders` and `GET …/documents` (every folder, every document, light, for `SpaceStore`), `GET …/count?kind=`, get/create, `POST …/resolve` (the links, references and assets a live edit points to, as a CDN draft has them; every role), `PATCH …/:contentId` (rename/move), `PUT …/:contentId/data`, `POST …/:contentId/clone`, `POST …/:contentId/publish`, `POST …/:contentId/unpublish`, `DELETE` (`:contentId` = UUID); no document is created or cloned from a deprecated schema (409); every route checks the space first |
| Translations | `/api/app/spaces/:s/translations` CRUD (`GET` paged and filtered), `GET …/nodes` (one level of the key tree), `GET …/labels`, `PUT …/:translationId/locales/:localeId`, `PUT …/:translationId/key` (rename; `:translationId` = UUID), `POST …/publish`, `GET …/export/:locale?format=` (one locale as a flat or nested JSON download), `POST …/import/check` and `POST …/import` (what an import of one locale would change, and the import: developers and up), `POST …/translate` (one step of Translate Locale: the next 50 keys translated and saved), `DELETE` (all); every route checks the space first |
| Machine translation | `POST /api/app/spaces/:s/translate` (`content` or `items`); whether it is configured: `GET /api/config` (`translate.enabled`) |
| Assets | `/api/app/spaces/:s/assets` list (paged: folders first; `?parentId=` (absent: root), `?deep=`, `?kind=`, `?fileType=`, `?search=`), `GET …/folders` and `GET …/files` (every folder, every file, light, for `SpaceStore`), `count?kind=`/get, `GET …/:assetId/usage`, `GET …/:assetId/{thumbnail,preview,original,download}` (the bytes), `POST …/folders`, `POST …/files` (multipart, fields before file; an unknown field is a 400), `PUT …/:assetId/file` (the file of an asset imported without it), `PATCH …/:assetId` (rename and/or move: `parentId`, null is the root, as contents), `POST …/:assetId/replace` (`{ replacementId, remove }`: another file of the same kind in every document, draft and published), `DELETE …/:assetId` (409 while a document uses it, or a file under the folder). Every route checks the space first (404 "Space not found"), then the asset (404 "Asset not found"); ids that aren't UUIDs are 404s |
| Tokens / webhooks | `/api/app/spaces/:s/tokens` (+ `POST …/:id/regenerate`), `POST /api/app/spaces/:s/temporary-tokens` (the caller's token for Links and the JSON items, for an hour, the same until 15 minutes before: content writers), `/api/app/spaces/:s/webhooks` (+ `PATCH …/:id/status`, `POST/DELETE …/:id/secret`, `GET …/:id/logs`, `POST …/:id/logs/:logId/resend`) |
| Integrations (admin) | `/api/app/admin/integrations`: `GET`, `PUT/DELETE …/:id`, `PATCH …/:id/enabled`, `POST …/:id/test`, `PUT …/translate-primary` |
| Misc | `GET /api/app/spaces/:s/plugins/unsplash/{search,random}` |

Writes are transactional; change events, and dropping the snapshots a write makes stale (the next ones get a new `cv`),
are part of the same transaction, and webhooks are sent only after it commits.

## Background work

There is no task queue: what a user starts runs in its request, or in small steps the browser asks for (Translate Locale).
In the background run the Firebase import (`modules/firebase-import/workers/`), reading asset metadata again after an
upgrade (`AssetMetadataRefreshService`), webhook deliveries, mail and the hourly clean-ups. The
clean-ups and the metadata run every hour or day, on one instance, through the table `background_jobs`: [Background jobs](../../docs/server/architecture.md#background-jobs).

## Migrating from a Firebase install

Spaces are imported from a running Firebase-era environment in the admin UI, one at a time: Admin → Spaces →
*Import from Firebase* (`src/modules/firebase-import/`, App API `/api/app/admin/firebase-import`). The module is
self-contained: `workers/firebase-import.runner.ts` runs the stages, one `services/*-import.service.ts` per stage
writes through its own `repositories/*-import.repository.ts`, and `utils/` holds the migration API client and the
reference rewrite. See
[docs/deployment/migrate-from-firebase.md](../../docs/deployment/migrate-from-firebase.md) and the design in
[docs/roadmap/firebase-space-import.md](../../docs/roadmap/firebase-space-import.md).
