# Publish Flow & Cache Invalidation

> Related: [CDN & Caching](cdn-caching.md) · [Concepts](concepts.md) · [Webhooks](webhooks.md)

## Overview

Publishing takes a snapshot of content into `content_snapshots`, and of translations into `translation_snapshots` (`version = 'published'`). The public API serves published requests from those rows. Drafts (`?version=draft`) are snapshots too (`version = 'draft'`), built on the first draft request after a change; so are the `/links` lists (`content_link_snapshots`). Publishing is the only way to make content visible to `public` tokens, in `/links` too; two changes reach what is already published without it ([below](#what-changes-published-data-without-a-publish)).

Every write follows the same shape on the server: one transaction that changes the rows, drops the snapshots it makes stale and moves the [`cv`](cdn-caching.md) (content: the changed documents' drafts and the `/links` lists, under the space's contents lock, and the space's content versions; translations: the draft maps, under the translations lock) and queues change events (`pg_notify`, delivered to the UI over SSE). Webhooks are dispatched only **after** the transaction commits, so a receiver that fetches the API sees the new state.

---

## Content Publish Flow

```
1. User clicks "Publish" in the UI
2. Angular ContentService → POST /api/app/spaces/:spaceId/contents/:id/publish   (CONTENT_WRITERS)
3. ContentService.publish(), in one transaction:
   a. reads the document (or, for a folder, every document under it that changed since it was
      last published) and the space's schemas
   b. extracts locale-specific data for each space locale (buildDocumentStorage) and upserts one
      published content_snapshots row per (content, locale), all with the publish time as built_at
      (a removed locale already lost its rows)
   c. stamps contents.published_at (updated_at is left alone, so "changed since publish" works)
   d. moves the space's content versions, draft and published (content_versions): the new cv of
      every document of the space
   e. drops both /links lists (published_at is in them) and emits `contents` change events
4. After commit: CONTENT_PUBLISHED webhook
5. Requests for any document of the space get the new cv → cached responses bypassed, so pages that
   reference or link to the published document show it too
```

### Content Drafts

`GET /api/cdn/v1/.../contents/...?version=draft` serves the document's draft snapshot in that locale, built on the first draft request after a write of the document dropped it (`ContentDeliveryRepository.findDrafts()` → `buildDocumentStorage()`), with the schemas as they are then. Consequences:

- A draft exists for every document and locale (Firebase-era draft files were written on save, and absent for never-edited documents).
- Saving, renaming or moving a document drops its drafts (a folder move, those of everything under it), and moves the draft `cv` of the space's documents. Saving leaves the published `cv` alone; a rename or move rewrites the path (`slug`, `fullSlug`, `parentSlug`) in its published snapshots, and in those of every published document under a moved folder, and nothing else (`ContentRepository.movePublishedPaths`), and moves the published `cv` too, unless nothing published was touched. A folder publish after a move therefore has nothing to fix: it still publishes only the documents whose data changed.
- A schema edit drops nothing: a draft keeps the schemas it was built with until its document changes. Changing the space's default locale drops every draft; removing a locale deletes its snapshots, draft and published.
- Writes that drop drafts and the draft builds take the space's contents lock (`lockContents` in `apps/server/src/shared/data-rules/content-snapshots.ts`), so a build never stores a document read before a write that has since committed.

### Content Unpublish Flow

```
1. Angular → POST /api/app/spaces/:spaceId/contents/:id/unpublish   (CONTENT_WRITERS)
2. ContentService.unpublish(), in one transaction:
   - for a document: clears published_at and deletes its published content_snapshots rows (drafts stay)
   - for a folder: does the same for every published document under the folder
   - moves the content versions, drops both /links lists, emits change events
3. After commit: CONTENT_UNPUBLISHED webhook
```

---

## Translation Publish Flow

```
1. User clicks "Publish Translations" in the UI
2. Angular TranslationService → POST /api/app/spaces/:spaceId/translations/publish   (CONTENT_WRITERS)
3. TranslationService.publish() → TranslationSnapshotRepository.publish(), in one transaction:
   a. takes the space's translations lock
   b. reads every translation row of the space
   c. per space locale, builds the flat key/value map, filled from the default locale
      (buildTranslationMap), and replaces the space's published snapshots with them, all with one
      built_at: the new published cv. Draft snapshots and their cv are untouched.
4. After commit: TRANSLATION_PUBLISHED webhook
```

Publishing a space with no translations is allowed and serves `{}`.

---

## Translation Drafts

Draft translations are snapshots built from the `translations` rows (`apps/server/src/modules/translations/repositories/translation-snapshot.repository.ts`). A write that changes what a draft would hold drops the space's draft snapshots in its own transaction; the first draft request after it builds every locale at once (one `built_at`, the new draft `cv`). The published `cv` doesn't move. Writes, publishes and draft builds of one space take the same lock (`pg_advisory_xact_lock` named for the space's translations; `lockTranslations` / `dropTranslationDrafts` in `apps/server/src/shared/data-rules/translation-drafts.ts`, which every module that writes translations or a space's locales calls), so a build never stores a map read before an edit that has since committed. The Firebase-era `translation-publishdraft` callable that the UI fired after every edit is gone.

Writes that drop the drafts: every translation save, delete all, machine translation, an import, the CLI push, and adding or removing a space locale or changing the default locale (a removed locale also loses its published snapshot).

### Frontend saves (add / edit / rename / delete)

```
1. User saves a translation key in the UI
2. Angular TranslationService → /api/app/spaces/:spaceId/translations[...]   (POST / PATCH / PUT / DELETE)
3. TranslationService → TranslationRepository.write(), in one transaction: row change + draft snapshots dropped + change events
4. After commit: TRANSLATION_CHANGED webhook
```

### Import (POST /api/app/spaces/:spaceId/translations/import)

One locale from a flat or nested JSON, read by the browser. `TranslationService.import()` checks every key, then `TranslationRepository.importLocale()` writes all rows in one transaction and drops the draft snapshots; one TRANSLATION_CHANGED webhook after the commit, if anything was written.

### CLI push on the Management API (POST /api/management/v1/spaces/:spaceId/translations/:locale/create, …/:locale/update, …/translations/delete)

```
1. Each action writes its rows in one transaction
2. The same transaction drops the draft snapshots (when something was written)
3. After commit: TRANSLATION_CHANGED webhook (when something was written)
```

---

## Cache Invalidation

The `cv` is a time in epoch milliseconds, separately for draft and published: one for all documents of a space, one for the `/links` list, one per translation locale. A redirect to the current `cv` is what invalidates caches in front of the API:

```
Published at 1760000000000  →  request redirects to ?cv=1760000000000  →  CDN/proxy has it cached ✓
Any document published       →  the space's published version = 1760000500000
New request for it          →  no cv / stale cv  →  redirects to ?cv=1760000500000  →  cache miss, fetches fresh
```

After the first cache miss for the new cv, a CDN or caching proxy keeps the response for up to 7 days (`s-maxage`). See [CDN & Caching](cdn-caching.md).

---

### What changes published data without a publish

- **A new slug or a move** rewrites the `fullSlug` of the published versions under it.
- **Replacing a file** puts the new file into every published version that shows the old one
  ([Replacing a file](features/spaces/assets.md#replacing-a-file)). Nothing else of the draft goes online with it.

Both move the published `cv`.

---

## Where Published Data Lives

```
content_snapshots       PK (space_id, content_id, version, locale)  data json, built_at
content_versions        PK (space_id, version)                      changed_at (the cv of every document)
content_link_snapshots  PK (space_id, version)                      data json, built_at (the /links cv)
translation_snapshots   PK (space_id, version, locale)              data json, built_at (the translation cv)
```

Only binary files are in storage (`spaces/{spaceId}/assets/...`, in a folder or a bucket). The Firebase-era `contents/{id}/{locale}.json`, `draft/` and `cache.json` files are gone; an import from Firebase brings drafts only; the space is published again after the import.

---

## Link & Reference Resolution

Content documents can include `links`, `references`, and `assets` arrays (IDs of other content/assets). The CDN API resolves these on request when the consumer passes:
- `?resolveLink=true` — resolves links to `ContentMetadata` objects from the `/links` list of the same version (published:
  folders and published documents only; unpublished targets are left out)
- `?resolveReference=true` — resolves references to content documents, with their own id arrays stripped
- `?resolveAsset=true` — resolves asset IDs to full asset metadata via `resolveAssets()`

Resolution is done at request time with batched `where id = any(...)` queries: links from the `/links` list of the request's version, assets from `assets`, and references from `content_snapshots` in the request's version (drafts built when missing), in the same locale with no fallback. This adds latency but avoids denormalization.

### The id arrays are storage-only

`links`/`references`/`assets` exist on the **stored** document but are never returned to a consumer:

- **Top level** — the CDN handlers destructure them out and replace them with resolved maps (`{}` when nothing resolves), or omit the keys entirely when the corresponding `resolve*` flag is absent.
- **Inside a `references` map** — `stripStorageIds()` (`apps/server/src/modules/contents/utils/strip-storage-ids.ts`) removes them, so a resolved reference carries only its metadata, `locale` and `data`.

They are redundant on the wire: each one is a denormalized index of edges that already exist in `data`, since a `reference` field value is `{ kind: 'reference', uri }`. A consumer follows a further reference by reading that `uri` and looking it up in the same map — which is also why reference resolution can stay one level deep without losing information.

Do not reintroduce them into a response. `stripStorageIds` uses a rest-destructure so a field added to `ContentDocumentStorage` later is carried through rather than silently dropped, and its tests pin both behaviours.

---

## Implementation Files

- `apps/server/src/modules/contents/services/content.service.ts` — content `publish`/`unpublish`, webhooks after commit
- `apps/server/src/modules/contents/repositories/content.repository.ts` — the writes and their transaction: `write()` (snapshots dropped, change events), the publish snapshots
- `apps/server/src/modules/translations/services/translation.service.ts` — translation `publish` and the app's writes; `repositories/translation.repository.ts` — the write transaction (row change, draft snapshots dropped, change events)
- `apps/server/src/shared/data-rules/content-snapshots.ts` — the contents lock, `moveContentVersions`, `dropContentDrafts`, `dropContentLinks`, `dropContentLocale`
- `apps/server/src/modules/contents/utils/content-extract.ts` — locale extraction (`buildDocumentStorage`)
- `apps/server/src/modules/contents/services/content-delivery.service.ts` — published/draft document reads, `/links`, link/reference/asset resolution (queries and the draft and `/links` builds in `repositories/content-delivery.repository.ts`)
- `apps/server/src/modules/translations/services/translation-delivery.service.ts` — published/draft translation reads and the Management API translation actions (the CLI push); `buildTranslationMap` in `utils/translation.utils.ts`
- `apps/server/src/modules/translations/services/translation.service.ts` — the App API's writes, the import included; `repositories/translation.repository.ts` writes each in one transaction and drops the snapshots it makes stale
- `apps/server/src/modules/translations/controllers/translation.management.controller.ts` — translation actions (create, update, delete: the CLI translation push) on the Management API
