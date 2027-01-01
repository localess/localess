# Server architecture: modules and layers

> Part of the [server rules](README.md): this page is the big picture; [organisation](controllers-services-repositories.md),
> [naming](naming.md) and [pagination](pagination.md) hold the detailed rules. Related:
> [apps/server/README.md](../../apps/server/README.md) · [Database structure](../roadmap/database-structure.md)

How server code is organised: independent feature modules (`apps/server/src/modules/<feature>/`), one folder per layer
inside each, and a `shared/` module for what every module uses. Every module follows it, and every new one must.

```
src/
  infra/     technical plumbing: config, database (connection, schema, migrations, transaction()), storage, events, http
  shared/    what every module may use: services (mail, webhook delivery), repositories, entities, transformers, data rules, queries, utils
  modules/   independent features, each with its own layers
  auth/      sessions, password reset, guard, decorators, token checks: cross-cutting, layered like a module
```

## Modules are independent

- A module has its **own** controllers, services and repositories, registered in its own `<feature>.module.ts`.
- **No module imports another feature module.** What it needs from elsewhere, it reads with its own query.
- **Tables are shared, queries are not.** Several modules may read and write the same table, each with the queries its
  own job needs (the Firebase import writes translations with its `TranslationImportRepository`; translations has its own `TranslationRepository`).
- **Except a read every module makes the same way:** it is one repository in `shared/repositories/`
  (`SpaceLookupRepository`: a space and its locales), not a copy per module.
- A module may use `infra/`, `shared/` and `auth/`.

## Auth

`auth/` is not a feature but what every feature relies on: the global `AuthGuard`, the `@Public` / `@RequireRole` / `@SignedIn` / `@AllowBeforePasswordChange`
decorators (`decorators.ts`; who may do what: a global role and space roles, the lists of `@localess/shared` `roles.ts`,
[User Roles](../frontend-permissions.md)), `CurrentUser` / `CurrentRole` / `CurrentSessionId` (`request-context.ts`), and `ApiTokenModule`
(`TokenAuthService` and the token guards, which every module with a CDN or Management controller imports). Inside it is layered
like a module, and it imports no feature module:

```
auth/
  auth.module.ts  api-token.module.ts  auth.guard.ts  decorators.ts  token-auth.decorators.ts  request-context.ts
  controllers/   auth.controller.ts  app-config.controller.ts
  guards/        cdn-token.guard.ts  management-token.guard.ts
  services/      auth.service.ts  session.service.ts  password-reset.service.ts  token-auth.service.ts
                 sign-in-throttle.service.ts  auth-cleanup.service.ts  space-access.service.ts
  repositories/  session.repository.ts  password-reset-token.repository.ts  auth-user.repository.ts  api-token.repository.ts
                 space-member-lookup.repository.ts
  utils/         password.ts  session-cookie.ts  token-hash.ts  public-url.ts  api-token.ts  attempt-counter.ts
```

**A role in a space is decided in one place:** `SpaceAccessService` (`findRole(user, spaceId)`, `findSpaceRoles(user)`), the
higher of `users.role` and the user's `space_members` row. The guard asks it on every route with `:spaceId` and leaves the
answer on the request: a handler takes `@CurrentRole()` and passes it on. `user.role` in a feature module would miss the
space role; `architecture.test.ts` allows it only where no single space is meant (the names of one's spaces, the streams).

`AuthModule` exports `SpaceAccessService` (from `SpaceAccessModule`, which `ApiTokenModule` uses too, for the temporary
tokens), `AuthService` (re-checking a password), `SessionService` (signing a user out) and `PasswordResetService` (reset
links) for the users module. Auth reads and writes `users` and `user_credentials`
with its own `AuthUserRepository` (sign-in, reset); Admin → Users and the own profile are the
users module's, with their own `UserRepository`.

## Layers

| Layer | Folder | Does | Never does |
|---|---|---|---|
| **Controller** | `controllers/` | Handles the request and sends the response: validates the body and params (zod pipes), authorises (guards, token checks), calls the service, sets HTTP details (status, headers, `Cache-Control`, redirects, v1 error bodies) | Touches the database, holds business rules |
| **Service** | `services/` | All business logic: rules and validation against the domain (a value only for a space locale), orchestration of repositories, external providers, webhooks after commit; returns domain models through a transformer | Writes queries, knows the request or the reply |
| **Transformer** | `shared/transformers/` | Pure mapping from one model to another, mostly a database entity to the API DTO / shared model | I/O, decisions |
| **Repository** | `repositories/` | Every database action: queries, writes, transactions, locks, change events (`pg_notify`); turns constraint violations into errors | Business rules, HTTP, calling services |

How a module splits into controllers, services and repositories (one set per entity and sub-entity), and what each
layer may do in detail: [Controllers, services and repositories](controllers-services-repositories.md). Every name:
[Naming](naming.md).

Two folders for what is none of the four (request shapes are not here: they live in `@localess/shared`,
[rules](controllers-services-repositories.md#models-request-shapes)):

| Folder | What goes there |
|---|---|
| `utils/` | Pure functions without I/O: parsing, hashing, formatting, algorithms (`buildTranslationMap`, `image-transform`, `asset-etag`) |
| `workers/` | Background work outside a request (the Firebase import runner) |

A module creates only the folders it needs. The `<feature>.module.ts` stays at the module root. Unit tests sit next
to the file they test (`shared/utils/chunk-by-size.test.ts`); integration tests stay in `apps/server/test/`.

```
modules/translations/
  translation.module.ts
  controllers/   translation.controller.ts  translate.controller.ts  translation.cdn.controller.ts  translation.management.controller.ts
  services/      translation.service.ts  translation-delivery.service.ts
  repositories/  translation.repository.ts  translation-snapshot.repository.ts
  utils/         translation.utils.ts
```

## JSON bodies

`registerJsonBody` (`apps/server/src/infra/http/json-body.ts`) reads every JSON body, before any guard or schema sees it. An empty
one is none. One over 5 MB (`REQUEST_MAX_BYTES`), or with more than 100,000 values (`REQUEST_MAX_VALUES`: every text, number,
list and object counts as one), is a 413.

**Why values are counted:** zod keeps an issue for each wrong value, so a 5 MB body of them, millions of values, took all the memory and stopped the server with a single request.
A `.max()` on a list helps that list only; it can't cover records and blocks nested in blocks. A union keeps the issues of
each of its options as well, so `zContentValue`, a union of every shape a content value can have, tells a wrong value as
one plain issue: keep it so, and avoid wide unions in large lists.

## Models

- **Entities** are the Drizzle rows. The schema stays in one file, `infra/database/schema.ts` (drizzle-kit generates
  the migrations from it). Their types are in `shared/entities/`, one file per table (`translation.entity.ts`:
  `TranslationEntity` the row, `TranslationInsertEntity` the row to insert, `TranslationSelect` the row with its
  relations from `infra/database/relations.ts`), and nowhere else: an entity is what the
  database holds, a model of `@localess/shared` is what the API exposes, and a transformer maps one to the other.
  A repository's narrower or wider shape is built from them (`Pick<ContentSnapshotEntity, …>`, `SpaceWithLocales`: a
  `SpaceEntity` with its default locale and locales).
- **Domain models and API DTOs** are the types in `@localess/shared` (one definition for server and web). Transformers
  map an entity to them; they all live in `shared/transformers/`, one place for every module. Controllers send what the service returns.
- **Request models** (what a client sends: bodies, queries) are in `@localess/shared` too: the zod schema `zX` and its
  type `X` side by side, one definition for the server's validation and the web's body
  ([rules](controllers-services-repositories.md#models-request-shapes)).

## Transactions

A repository method is one consistent database action, and it owns its transaction:

```ts
update(spaceId: string, id: string, values: TranslationUpdate, tx?: Transaction): Promise<void> {
  return transaction(this.db, tx, async t => {
    // lock, write, drop the draft snapshots, pg_notify: everything that must change with the row
  });
}
```

- **Its own transaction by default.** Everything that keeps the data consistent with the write happens inside it:
  locks, related rows (dropping draft snapshots), change events.
- **Or the caller's.** Every method that writes takes an optional `tx`. Given one, `transaction()` runs the work as a
  savepoint inside it, so an action across repositories of the module commits or rolls back as a whole.
- **Repository → repository** within the module is allowed, passing the transaction. A repository never calls a
  service.
- **Data rules** that every writer of a table must follow, whatever the module, are functions in `shared/data-rules/`,
  called inside the writer's transaction (see [Shared](#shared)).
- **Webhooks and other side effects outside the database** run in the service, after the repository returned, so they
  only fire for committed data.
- **Checks:** business validation (a value only for a space locale) is the service's. Integrity is the database's and
  the repository's: unique keys and foreign keys are constraints, and the repository turns a violation into an error
  (`ConflictException`; `isUniqueViolation(error, '<index>')` names the index, so no other violation is mistaken for
  it). A service may check first for a friendlier or cheaper answer (a free email before hashing a password), but two
  requests can both pass that check: the constraint decides. Or it answers `undefined` for a row that is not there, which the service turns into a 404.

## Shared

`shared/` is the `SharedModule` (global) plus plain functions; any module may use it, it uses no feature module.

| Folder | What goes there | Today |
|---|---|---|
| `shared/services/` | Services every module may inject, provided by `SharedModule` | `MailService`, `WebhookDispatcher`, `IntegrationService` (whether an integration is on and with what values: env, or saved in Admin → Settings), `TranslateService` (machine translation over the connected providers: the translate route, the steps of Translate Locale), `SecretResealService` (after a key rotation, moves every sealed value to the current key at boot), `AssetMetadataService` (size, duration, orientation, embedded alt of a stored file: assets and their background refresh, space templates, the Firebase import; `ASSET_METADATA_VERSION`), `BackgroundJobService` (the jobs the server starts by itself, [below](#background-jobs)), `StorageSweeperService` (deletes queued stored files, as a job and when a delete kicks it) |
| `shared/repositories/` | What those services read and write, and the reads every module shares | `WebhookDeliveryRepository`, `StorageDeletionRepository`, `AppSettingRepository`, `IntegrationSettingRepository` (`IntegrationService`'s rows); `SealedValueRepository` (every value sealed with the `SecretBox`, across tables: a new kind of sealed value is added there); `SpaceLookupRepository` (`space-lookup.repository.ts`): whether a space exists, and the space with its default locale and locales (`SpaceWithLocales`), for every module that checks a locale or falls back to the default |
| `shared/entities/` | The database entity types, one file per table: `<entity>.entity.ts` with `<Entity>Entity` (`$inferSelect`), `<Entity>InsertEntity` (`$inferInsert`) and `<Entity>Select` (with its relations, for `db.query … { with }`); never sent as they are (a transformer maps them to the shared models) | `user.entity.ts`: `UserEntity` (the signed-in user, `CurrentUser`), `asset.entity.ts`, `content-snapshot.entity.ts`, … |
| `shared/transformers/` | Every transformer | `toUser`, `toSpaceMember` (user.transformer.ts: the shared `User`, auth, users and spaces), `toTranslation`, `translationsByKey`, `toSchema`, `schemasByName`, `toContent`, `toContentMetadata`, `toAssetMetadata` (content.transformer.ts), `toAsset` (asset.transformer.ts), `toSpace`, `toPublicSpace` (space.transformer.ts), `toToken`, `toWebhook`, `toWebhookLog`, `toFirebaseImport` (firebase-import.transformer.ts) |
| `shared/data-rules/` | Rules every module that writes a table follows, inside its own transaction | `translation-drafts.ts`: `lockTranslations`, `dropTranslationDrafts`, `dropTranslationLocale`: whoever changes translations, a space's locales or its default locale drops the draft maps under the translations lock (translations, spaces); `password-reset-links.ts`: `voidPasswordResetLinks`: whoever changes a user's password or email, or disables them, deletes the user's unused reset links (auth's reset, the users module's profile and Admin → Users) |
| | | `content-snapshots.ts`: `lockContents`, `dropContentDrafts`, `dropContentLinks`, `dropContentLocale`: whoever writes contents, a space's locales or its default locale drops the snapshots it makes stale under the contents lock (contents, spaces, the Firebase import) |
| | | `space-members.ts`: `publishSpaceMember`: whoever gives, changes or takes away a role in a space tells the user's streams and the space's members (spaces, users) |
| | | `storage-deletions.ts`: `scheduleAssetFilesDeletion`, `scheduleSpaceFilesDeletion`, `guardUpload`, `releaseUploadGuards` (every module that deletes rows with stored files, or stores a file before its row) |
| `shared/queries/` | Queries several modules build on (plain functions taking the database or a transaction) | `content-tree.query.ts`, `asset-tree.query.ts` (the trees' paths and subtrees) |
| | | `user.query.ts`: `USER_SIGN_IN` (the `with` of every user the App API answers: the credential's key for `hasPassword`), `UserWithSignIn`, `USER_ACCESS` (that, with the roles in single spaces); for `toUser` in auth and users |
| | | `schema.query.ts`: `applySchemaPushPlan`, the write of a schema push plan, its creates and updates (the CLI push in schemas), inside the caller's transaction; `lockSchemaReferences`, which locks the schemas written fields refer to (schemas); `lockSchemas`, one schema write of a space at a time; `schemaNames` |
| `shared/integrations/` | The external providers behind `IntegrationService` (plain classes, listed in `integration-providers.ts`) | `deepl.integration.ts`, `google-translate.integration.ts`, `unsplash.integration.ts` |
| `shared/http/` | Request plumbing that knows the domain | `space-id.ts`: resolves a legacy (Firestore) space id and answers 503 while a space imports; `space-exists.pipe.ts`: `@Param('spaceId', SpaceExistsPipe)`, 404 before the handler for an unknown space (the SSE stream of a space: once its handler returns, the 200 is sent). No controllers: every endpoint lives in a module (the SSE change streams are `modules/events/`) |
| `shared/utils/` | Pure functions several modules use | `webhook-request.ts` (SSRF-checked requests: webhook delivery, the Firebase client); `paging.ts` (`offsetOf`, `toPage`, `containsPattern`, `escapeLike`: see [Pagination](pagination.md)) |
| | | `schema.utils.ts` (`planSchemaPush`, `checkSchemaFields`, `fieldRefersTo`, `isSchemaChanged`, `docSchemaToExport`), `stable-json.ts`, `labels.utils.ts` (`isLabelsEqual`): schemas |
| | | `work-limiter.ts` (`KeyedWorkLimiter`: the schema writes of a space wait in line without a database connection, 503 past 50), `cut-text.ts` (`cutText`: a name or text cut to a limit, never inside an emoji), `listed-documents.ts` (`listedDocuments`: the documents a 409 names) |
| | | `asset-files.ts` (`toOriginalName`, `assetOriginalKey`: a stored upload's name and key): assets, space templates, the Firebase import; `embedded-alt.ts`, `media-duration.ts`, `media-orientation.ts`, `media-pages.ts` (`isAnimatedPages`, also asset delivery): `AssetMetadataService` |

A new shared service (a queue, a message broker) goes in `shared/services/` and is added to `SharedModule`. `infra/`
stays technical (database connection, storage drivers, events, HTTP plumbing) and knows no domain.

## Background jobs

- **Rule:** what the server does by itself, without a request, is a background job: its service registers it with
  `BackgroundJobService` (`shared/services/background-job.service.ts`) in `onModuleInit`, a name and a `run(signal)`:

  ```ts
  onModuleInit(): void {
    this.backgroundJobService.register({ name: 'asset-metadata-refresh', run: signal => this.refresh(signal) });
  }
  ```

  It runs once an hour (or every `everyMs`, when the job sets one) on every install, without a setting, and **on one instance**, however many there are. The service does the
  rest: the time, the claim, the errors, the shutdown. A long run checks `signal.aborted` between two pieces of work and stops.
- **The first one gets it.** The job's row in `background_jobs` holds `next_run_at`. Every instance waits for that moment; the
  first one there moves it ahead by the interval, in one statement, and runs the job. The others find the new time and wait for it. A
  server that starts runs only what is due.
- **A run that takes long** moves `next_run_at` on every 10 minutes, and holds it at least 20 minutes ahead (a job may be due
  more often), so no other starts beside it. One cut off by a
  stopping server makes the job due at once, so the next start goes on (a server that runs on request may be up for minutes only).
  After a crash the job runs again at its next time.
- **The row tells how it went:** `last_started_at`, `last_finished_at`, `last_error`. Started after it finished: it runs, or was cut
  off.
- **A container frozen in the middle of a run until the next one** may wake up beside the next one (its `signal` is aborted then), so a
  run must do no harm in that moment: delete what is older than, lock each row it takes, or write the same result twice.

| Job | Every | What it does |
|---|---|---|
| `auth-cleanup` | Hour | Deletes expired sessions, reset links and temporary tokens |
| `webhook-log-cleanup` | Day | Deletes webhook logs older than `LOCALESS_WEBHOOK_LOG_DAYS` |
| `storage-sweep` | Hour | Deletes the stored files still queued in `storage_deletions`, all that are due; five failures in a row end the run |
| `asset-metadata-refresh` | Hour | Reads images and videos again whose metadata an older version read |

- **Work that is a queue of rows** keeps its own table, taken row by row with `FOR UPDATE SKIP LOCKED`, so several instances can share
  it. `StorageSweeperService` does both: a delete sweeps at once, on the instance that served it, without asking for the job;
  the job picks up what that left behind.
- **What a user starts** is no background job: it runs in its request, in steps the browser asks for, or has a table of its own with a
  heartbeat (`firebase_imports`).
- **Don't:** `@Interval`, `setInterval` or work in `onApplicationBootstrap` of a service's own; a flag in memory (it holds for one
  instance); a variable that says which instance does the work. (One is left: the Firebase import looks every minute for a run whose
  instance stopped.)
- **Test:** `test/background-jobs.test.ts`; a job's own calls the method its `run` calls (`service.refresh(signal)`), a second server on the same
  database with `createSecondInstance` (`test/test-app.ts`).

## Shutdown

Nest owns the stop signals (`enableShutdownHooks` in `app.factory.ts`); nothing else registers a `process.on('SIGTERM')`.
`releaseShutdownSignals()` (`infra/database/embedded-postgres.ts`) removes the handler embedded-postgres registers on
import, which stopped Postgres in parallel with the services and exited before they finished. On a stop, Nest clears the
scheduled jobs (`beforeApplicationShutdown`), closes HTTP, then runs `onApplicationShutdown` module by module, feature
modules first and the global ones last: work that must finish (webhook deliveries, mail) waits for it there,
and `DatabaseModule` ends the pool, then stops the embedded cluster, after everything else. The CLI closes its own
context and keeps the library's handler.

Closing HTTP waits for every connection, and a platform kills the container after a few seconds, so none may stay open:
live-update streams end with the events (`EventStreamService`), and HTTP/1 connections are closed as soon as their last
request is answered (`infra/http/idle-close.ts`).

## Naming

Files, classes, methods, models, utils: [Naming](naming.md).

## Status

| Module | Layered |
|---|---|
| translations, integrations, webhooks, plugins, spaces, schemas, contents, assets, users, firebase-import, events (and `auth/`) | ✅ |

Every module is layered.

**firebase-import is deliberately self-contained.** It writes every table of a space (spaces, space locales and
environments, tokens, webhooks, translations, schemas, assets and their files, contents, its `firebase_imports` runs)
with its own repositories, written for the import (bulk inserts, the space created with its run link in one
transaction), and borrows no other module's repository or service. It still follows the shared data rules
(dropping the content drafts and `/links` lists when the import finished) and uses the shared `AssetMetadataService` for imported files:

```
modules/firebase-import/
  firebase-import.module.ts
  controllers/   firebase-import.controller.ts
  services/      firebase-import.service.ts  space-import.service.ts  webhook-import.service.ts
                 translation-import.service.ts  schema-import.service.ts  asset-import.service.ts
                 content-import.service.ts  reference-rewrite.service.ts
  workers/       firebase-import.runner.ts
  repositories/  firebase-import.repository.ts  space-import.repository.ts
                 webhook-import.repository.ts  translation-import.repository.ts  schema-import.repository.ts
                 asset-import.repository.ts  content-import.repository.ts
  utils/         firebase-client.ts  firebase-docs.ts  rewrite-references.ts  firebase-import.utils.ts  content-data.ts
```
