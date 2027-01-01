# CDN & Caching

> Related: [Publish Flow](publish-flow.md) · [Auth Tokens](auth-tokens.md) · [V1 API](v1-api.md)

## Overview

The CDN API (`/api/cdn/v1/**`, and its deprecated pre-5.0 path `/api/v1/**`, same controllers) is served by the NestJS server (each feature's `*.cdn.controller.ts` under `apps/server/src/modules/`, shared plumbing in `apps/server/src/infra/http/v1/`). The Management API (`/api/management/v1/**`) is never cached: every response is `Cache-Control: no-store`, so a CDN rule only needs to cover `/api/cdn/*` (plus `/api/v1/*` for old asset URLs and SDKs). All CDN endpoints use a **cache-version redirect pattern** so that browsers and shared caches can keep responses long-term while still supporting instant invalidation after publish.

**There is no CDN in front of Localess by default.** The Firebase era got Firebase Hosting's edge CDN for free; a self-hosted server answers every request itself. For production, put a CDN or a caching reverse proxy (Cloudflare, Fastly, CloudFront, nginx/Varnish `proxy_cache`, …) in front of at least `/api/cdn/v1/**`. The responses are already CDN-ready: every cacheable response carries `public, max-age, s-maxage`, URLs are versioned by `cv`, and asset responses carry ETags. The proxy should key on the full URL including the query string, and honour `Vary: Accept-Encoding`. Without one, browsers still cache per client, but every redirect, JSON response and image transform (see [Transforms are not stored](#transforms-are-not-stored)) is served by the Node process.

---

## The `cv` (Cache Version) Pattern

Every CDN endpoint follows this flow:

```
Client request (no cv or stale cv)
  → Server finds the current version of what it would serve
  → 302 redirect to same URL + ?cv=<version>       ← cached 60s by default (per-token override)
  → Client follows redirect
  → Server returns actual JSON                     ← cached 7 days (browser and shared CDN)
```

The `cv` value is a time in epoch milliseconds. Each kind of answer has its own, separately for draft and published
(`version`; a request without it asks for the published one):

| Answer | One `cv` per | Where it is kept |
|---|---|---|
| Documents | space and version | `content_versions.changed_at` ([Content](#content-cv-one-for-the-documents-of-a-space)) |
| `/links` | space, version | `content_link_snapshots.built_at` |
| Translations | space, version and locale | `translation_snapshots.built_at` ([Translations](#translation-cv-the-snapshots-built_at)) |

(The Firebase-era `cv` was the GCS generation number of a `cache.json` marker file.)

### Content `cv`: one for the documents of a space

Every document of a space answers to the same `cv`: one for the drafts, one for the published documents
(`content_versions`, `space_id, version`). A document's answer holds more than the document: with `resolveReference`,
`resolveLink` and `resolveAsset` also the documents it references, the names and paths of the pages it links to, and its
files' alt text and metadata. With one version for all of them, a change to any shows on every page that uses it, once
the cached redirect has expired (60 s by default). Until 5.3.0 a document answered to its own `built_at`, and such a page
stayed as it was for up to 7 days, until it was published again itself.

The price: after a publish, caches ask for each page of the space once more. It is one read of stored rows per page.

There is no version per locale: the locale is in the URL already, and a publish writes every locale at once.

| Change | Draft `cv` | Published `cv` |
|---|---|---|
| Create or save a document | moves | – |
| Publish, unpublish (a document or a folder) | moves (a draft's links and references name the publish time) | moves, when a document was published or taken down |
| Rename, move or delete of a published document, or of a folder | moves | moves |
| Rename, move or delete of a document that is not published | moves | – |
| A file's name, alt text, source or bytes changed, its metadata read anew with another result, the file deleted (alone or with its folder) | moves | moves |
| A file replaced in its documents (**Replace…**) | moves | moves, when a published version used it |
| A file uploaded, an asset folder created or renamed | – | – |
| Default locale changed, a locale removed | moves | moves |
| A locale added | moves | – |
| Import from Firebase finished | moves | moves |
| Schema edit | – | – |

- The write and the new version commit together (`moveContentVersions()` in
  `apps/server/src/shared/data-rules/content-snapshots.ts`), and the version always moves ahead, even when the clock was
  set back.
- The CDN reads the `cv` **before** the document. A write in between then puts a newer document under the old `cv`, which
  nobody is sent to any more; the other way round an old document would stay under the new one for a week.
- A **database restore** goes back to an earlier `cv` that stood for the same data.
- One value may lag: the `updatedAt` of a linked page in a published document's `links` also changes with a save, which
  does not move the published `cv`. It is right again after the next publish in the space.

**What is stored.** Each document the API serves is a row of `content_snapshots` (`space_id, content_id, version,
locale`), and each `/links` list a row of `content_link_snapshots` (`space_id, version`):

- A **publish** writes the published snapshot of every space locale of the document. A folder publish does it for each
  document that changed since its publish.
- A **write of a document** (data, rename, move, a folder's move for everything under it) drops its drafts; the first
  draft request for a locale after it builds that locale's.
- A **rename or move** also rewrites the path (`slug`, `fullSlug`, `parentSlug`) in the published snapshots of the
  document, or of every published document under the folder, so the body agrees with the path the CDN found it at and
  with `/links`. Nothing else in them changes: unpublished edits stay unpublished.
- **Schema writes** drop nothing: a draft keeps the schemas it was built with until its document changes.
- **Space locales:** removing one deletes its snapshots (draft and published); changing the default locale drops every
  draft; adding one stores nothing (published requests get the default locale's snapshot until the next publish).
- **`/links`**: lists every folder and the published documents, or with `version=draft` (preview token) every folder and
  document. Any content write (data, publish and unpublish included) drops both lists; the next request builds its
  list with a new `built_at`, the list's `cv`.
- For an unknown locale, or a locale never published, the default locale's row is served. A document with nothing to
  serve answers 404 without a redirect.

Writes that drop snapshots and the builds of one space take the same lock (`lockContents()` in
`apps/server/src/shared/data-rules/content-snapshots.ts`), so a build never stores a document read before a write that
has since committed.

### Translation `cv`: the snapshot's `built_at`

Translations have no counter. Each map the API serves is a row of `translation_snapshots` (`space_id, version, locale`,
`version` = `'draft' | 'published'`), and its `cv` is the row's `built_at` in epoch milliseconds:

- A **publish** replaces the published maps of every locale, all with one new `built_at`: the published `cv` moves, the
  draft `cv` doesn't.
- A **translation write** (or a change of the space's locales or default locale) drops the draft maps. The first draft
  request after it builds every locale at once, with one new `built_at`: the draft `cv` moves, the published `cv`
  doesn't, so published URLs stay cached while a team edits.
- The redirect names the `built_at` of the row that will be served: for an unknown locale, or a space locale never
  published, the default locale's row and its `cv`.
- A `built_at` always names the same data, so a **database restore** never makes a `cv` that caches still hold serve
  other data.

Writes, publishes and draft builds of one space take the same lock (`lockTranslations()` in
`apps/server/src/shared/data-rules/translation-drafts.ts`), so a build never stores a map read before an edit
that has since committed.
---

## Cache-Control TTLs

| Scenario | `max-age` | `s-maxage` | Who respects it |
|----------|-----------|------------|-----------------|
| Redirect (cv missing or stale) | 60s (default) | 60s (default) | CDN edge + browser |
| Content/Translation/Links response | 7 days | 7 days | browser / CDN |
| Asset response (incl. `/original`, `/download`) | 365 days | 365 days | browser / CDN |
| Asset `304 Not Modified` | 365 days | 365 days | browser / CDN |
| Asset canonical-size redirect (`w`/`h` above source) | 365 days | 365 days | browser / CDN |
| 400 — invalid asset transform param, id, `version`, `kind` or on/off flag | 1 hour | 1 hour | browser / CDN |
| 404 — space not found | 7 days | 7 days | browser / CDN |
| 404 — content not published / not found in the locale or the fallback locale (content routes only) | 10 min | 10 min | browser / CDN |
| 404 — translations never published, slug not found | *(no `Cache-Control` header sent)* | | |
| 404 — asset: no `assets` row (asset genuinely does not exist) | 7 days | 7 days | browser / CDN |
| 404 — asset: row exists but stored file missing | `no-cache` | `no-cache` | browser / CDN |
| 404 — asset route with an old (Firestore) space id no space has yet | `no-cache` | `no-cache` | browser / CDN |
| any response to a [temporary token](auth-tokens.md#temporary-tokens) (`?token=tmp_…`: links opened from the app), redirects and errors included | `no-store` | `no-store` | none |
| 503 — any `/api/cdn/v1/spaces/:spaceId/**` while the space is importing from Firebase or its import failed (`Retry-After: 60`) | `no-store` | `no-store` | browser / CDN |

> Redirect TTL is a flat default (`CACHE_REDIRECT_MAX_AGE_DEFAULT`), not split by published/draft. It can be overridden per-token via the `cacheTtl` field of the token — see [Auth Tokens](auth-tokens.md) — where `cacheTtl: 0` disables caching entirely (`Cache-Control: no-cache`).
>
> "404 responses" is not a single behavior — it depends on which lookup fails (see rows above); some 404s carry no `Cache-Control` header at all.

Constants are defined in `apps/server/src/infra/http/v1/cache-control.ts` (`publicCache(seconds)` renders `public, max-age=…, s-maxage=…`):
```typescript
CACHE_MAX_AGE                   = DAY * 7       // 604800s
CACHE_SHARE_MAX_AGE             = DAY * 7       // 604800s
CACHE_ASSET_NOT_FOUND_MAX_AGE   = DAY * 7       // 604800s — 404 for an asset with no row
CACHE_ASSET_MAX_AGE             = DAY * 365     // 31536000s
CACHE_REDIRECT_MAX_AGE_DEFAULT  = MINUTE        // 60s — default redirect TTL, overridable per-token via `cacheTtl`
CACHE_BAD_REQUEST_MAX_AGE       = HOUR          // 3600s — cached 400 for rejected params (asset transforms, ids, `version`, `kind`, on/off flags)
```

---

### No ETag on JSON responses (by design)

Content, translation and links JSON responses carry no `ETag` and never answer `304`, unlike the Firebase-era Express server, which added a weak ETag to every JSON body. Freshness comes from the `cv` pattern instead: every publish moves the version, a stale `cv` redirects to the new URL, and a versioned URL is immutable for its 7-day TTL, so revalidation would only save re-sending one body after expiry. Don't add one without a client that needs it. Assets do carry ETags (see below).

## Endpoints

| Endpoint | Auth | cv source |
|----------|------|-----------|
| `GET /api/cdn/v1/spaces/:spaceId/translations/:locale` | Token (`public`; `version=draft`: `preview`) | `translation_snapshots.built_at` of the map served |
| `GET /api/cdn/v1/spaces/:spaceId/links` | Token (`public`; `version=draft`: `preview`) | `content_link_snapshots.built_at` of the list served |
| `GET /api/cdn/v1/spaces/:spaceId/contents/slugs/*slug` | Token (`public`; `version=draft`: `preview`) | `content_versions.changed_at` of the space and version |
| `GET /api/cdn/v1/spaces/:spaceId/contents/:contentId` | Token (`public`; `version=draft`: `preview`) | `content_versions.changed_at` of the space and version |
| `GET /api/cdn/v1/spaces/:spaceId/assets/:assetId` | None | N/A (no cv) |
| `GET /api/cdn/v1/spaces/:spaceId/assets/:assetId/original` | None | N/A (no cv) |
| `GET /api/cdn/v1/spaces/:spaceId/assets/:assetId/download` | None | N/A (no cv) |

### Asset transform bounds

**One URL, one output.** Every transform parameter is either honoured exactly as given or rejected
with `400` — nothing is silently adjusted. That rule exists for the cache, not for tidiness: any
value the server quietly rewrites means two URLs resolving to identical bytes, and a CDN keys on
the URL it was handed, so each alias is a separate edge entry and a separate run of sharp.

Concretely:

- **`?w=`/`?h=` above the source redirect** to the size the source can produce. `?w=5000` on a
  400 px asset returns `302 → ?w=400`. No upscaling, and every oversized spelling collapses onto one
  canonical URL rather than returning identical bytes under many — the same trick `cv` uses. With
  both dimensions the box shrinks proportionally, so `fit` semantics survive. An asset with no
  recorded dimensions is served as requested, since the source size is unknown.
- **`MAX_OUTPUT_DIMENSION` (8192 px) rejects rather than clamps.** `?w=9000` is a `400`, checked
  before the redirect. The ceiling bounds the decoded bitmap sharp must hold — an 8192 px edge is
  ~200 MB of raw pixels — so raising it means revisiting the server's memory
  allowance too.
- **Only a canonical decimal integer is accepted** for `w`/`h`/`q`. `w=400.9`, `w=0400` and `w=4e2`
  are all rejected, because each would render identically to `w=400` under a different cache key.

The stored original stays reachable via the `/original` route. See
[Assets — Parameter Validation](features/spaces/assets.md) for the full matrix.

**No format conversion happens implicitly, but quality is normalised.** A request without `?f=`
keeps the stored format and still re-encodes a still raster at that format's default quality, so a
bare URL is a *rendition* rather than the stored file. Animations, GIF, SVG and video are served as
stored. Passing `?f=webp` or `?f=avif` cuts transfer size further, and is opt-in. See
[Assets — Output Format](features/spaces/assets.md) for the full matrix.

Responses carry an `ETag` derived from the asset's stored `md5` (`assets.md5`, computed at upload or import; imported assets keep the Firebase-era hash, so their ETags are unchanged) plus a suffix describing the
**effective encode** — target format, quality, dimensions and fit. A matching `If-None-Match`
returns `304` **before** any storage read or re-encode. The suffix is built from the resolved encode
rather than the raw query so that two spellings producing identical bytes share an entry, while a
rendition can never collide with the `orig` tag the passthrough routes use.

---

## Transforms are not stored

Every transform (`?w=`, `?h=`, `?q=`, `?f=`, `?fit=`, `?thumbnail`) runs sharp in the request, from the original, as the
Firebase function did. Nothing is written: the 365-day, versioned responses are cached by the CDN in front and by
browsers. Each combination of parameters is a URL of its own, and the asset routes need no token, so a disk cache of
transforms would let anyone who sees one image URL fill the disk (5.0.0 had one before its release,
`LOCALESS_RENDITION_CACHE`; it was removed for that reason).

Only the two images the platform itself shows are stored, next to the original (in the storage folder or bucket):

```
spaces/{spaceId}/assets/{assetId}/{original_name}
spaces/{spaceId}/assets/{assetId}/renditions/thumbnail.webp   ← GET /api/app/…/assets/{id}/thumbnail, 512 px
spaces/{spaceId}/assets/{assetId}/renditions/preview.webp     ← GET /api/app/…/assets/{id}/preview, 2048 px
```

One each per asset, generated on the first request and deleted with the asset. `AssetDeliveryService` in
`apps/server/src/modules/assets/services/asset-delivery.service.ts` owns both.

Passthrough routes (`/original`, `/download`) and untransformed files stream from storage with
`Accept-Ranges: bytes` and honour a single `Range` request (`206`, or `416` when unsatisfiable), which
is what video players and resumed downloads need.

---

## CORS

Every CDN API response (`/api/cdn/v1/**` and `/api/v1/**`: JSON, `cv` redirects, assets, errors) carries
`Access-Control-Allow-Origin: *`, whether or not the request has an `Origin`, and no `Vary: Origin`
(`apps/server/src/infra/http/v1/cdn-cors.ts`). Shared caches key on the URL only (Cloudflare ignores `Vary: Origin`,
CloudFront leaves `Origin` out of its key by default): with an echoed origin, as up to 4.x, an SSR or build fetch (no
`Origin`) primed the cache with no CORS header, and a browser reading the same `cv` URL was blocked until the next
publish; two sites on one space blocked each other. With `*` the answer is the same for everyone, so a CDN needs no
`Origin` rule. The CDN API takes no cookies (the token is in the query), and `*` keeps browsers from sending any.

Preflights (the SDK sends `X-Localess-Agent` and `Content-Type: application/json`, so browsers ask first) are answered
`204` before routing: `GET, HEAD`, the requested headers, `Access-Control-Max-Age: 86400`. The App API and the
Management API send no CORS headers.

## Response Compression

`apps/server/src/app.factory.ts` registers `@fastify/compress` (gzip/deflate) for the whole server, so
every JSON response is compressed when the client sends `Accept-Encoding: gzip`. Measured against the
demo dataset, a translation locale file goes from ~490 KB to ~93 KB and the OpenAPI document from
~40 KB to ~5 KB — around 80% off the wire for the CDN endpoints overall.

The plugin decides from the response `Content-Type` (via `compressible`). That is what keeps the
asset route out of it without naming it: `image/*`, `video/*`, `application/zip` and
`application/pdf` are marked incompressible, so re-encoding an already-compressed JPEG never happens,
and a new asset MIME type cannot accidentally opt in. `image/svg+xml` is the deliberate exception —
it is text, so it does get compressed.

Two consequences worth knowing:

- Compressed responses carry `Vary: Accept-Encoding`, so a CDN keys a separate edge entry per
  encoding. In practice that is two (gzip and identity), since every browser and every mainstream
  HTTP client advertises gzip.
- The 1 KB threshold means small bodies — most notably the error 404s — are sent
  uncompressed, where gzip framing would only add bytes.

---

## Thundering Herd Problem

When content is published all consumers have a stale `cv`. Without a cached redirect, every consumer simultaneously hits the server (and Postgres). The redirect cache (60s default, per-token tunable) limits the stampede to one wave per CDN edge node or caching proxy — which is why a cache in front matters for high-traffic installs.

> See [Publish Flow](publish-flow.md) for when invalidation happens.

---

## Draft vs Published

| | Published | Draft |
|-|-----------|-------|
| `version` query param | absent | `version=draft` |
| Source | `content_snapshots` / `translation_snapshots` (`published`), taken on publish; `content_link_snapshots` (`published`) | `content_snapshots` / `content_link_snapshots` / `translation_snapshots` (`draft`), built on the first request after a change |
| Redirect TTL | 60s default (overridable via token `cacheTtl`) | 60s default (overridable via token `cacheTtl`) |
| Required token type | `public` or `preview` | `preview` |

---

## Implementation Files

- `apps/server/src/modules/{contents,translations,assets}/controllers/*.cdn.controller.ts` — the CDN route handlers (`@CdnToken`)
- `apps/server/src/infra/http/v1/v1-request.ts` — `cv` redirects (`needsRedirect`, `redirectToVersion`), `validIdParams`, `isDraft`
- `apps/server/src/infra/http/v1/cache-control.ts` — cache TTL constants
- `apps/server/src/auth/guards/cdn-token.guard.ts`, `apps/server/src/auth/services/token-auth.service.ts` — token check per request, the 5-minute token cache
- `apps/server/src/modules/assets/services/asset-delivery.service.ts` — transforms, the platform thumbnail and preview; `controllers/asset.cdn.controller.ts` — ETag/304, Range, Cache-Control
- `apps/server/src/shared/data-rules/content-snapshots.ts` — the contents lock, moving the documents' `cv`, dropping drafts, `/links` lists and a removed locale's snapshots (every module that writes contents, assets or a space's locales)
- `apps/server/src/modules/contents/repositories/content-delivery.repository.ts` — content snapshots: draft and `/links` builds
- `apps/server/src/modules/translations/repositories/translation-snapshot.repository.ts` — translation snapshots: publish, draft build
- `apps/server/src/shared/data-rules/translation-drafts.ts` — the translations lock, dropping the drafts (every module that writes translations or a space's locales)
