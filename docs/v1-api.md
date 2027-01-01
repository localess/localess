# V1 API: CDN API and Management API

> Related: [CDN & Caching](cdn-caching.md) · [Auth Tokens](auth-tokens.md) · [Publish Flow](publish-flow.md)

Two token-authenticated APIs are served by the NestJS server, on the same port as the app and the app API, with shared request plumbing in `apps/server/src/infra/http/v1/` (prefixes in `api-paths.ts`). Each is named before its version (`/api/<api>/v<n>`), so one can move to a `v2` without the other, and a proxy or CDN rule matches one prefix: cache `/api/cdn/**`, never `/api/management/**`.

- **CDN API** — `/api/cdn/v1/spaces/:spaceId/…`, read only, cacheable (`cv` redirects), `?token=` with a `public` or `preview` token (`*.cdn.controller.ts`, `@CdnToken`). It replaced the `publicv1` Firebase Function's delivery routes with the same query parameters, status codes, bodies and `Cache-Control` values. CORS: `Access-Control-Allow-Origin: *` on every `/api/cdn/v1/**` response, with or without an `Origin`, and no `Vary: Origin`, so a shared cache serves the same answer to every site ([CDN Caching](cdn-caching.md#cors)).
- **Management API** — `/api/management/v1/spaces/:spaceId/…`, live (`Cache-Control: no-store`, no token cache), `Authorization: Bearer` with a `management` token only (`*.management.controller.ts`, `@ManagementToken`). Used by `@localess/cli` and CI. No CORS headers.

**Legacy path `/api/v1/**` (deprecated).** Up to 4.x the CDN API lived at `/api/v1/spaces/:spaceId/…`. The same controllers still answer there (`CDN_SPACE_ROUTES`), with the same tokens, bodies, `Cache-Control` and CORS, because asset URLs pasted into sites, emails and rich text and every SDK released before 5.0.0 call it. Redirects (`cv`, a canonical image size, a Firestore asset id) stay on the path that was requested, so the two paths are cached separately. New clients use `/api/cdn/v1`. The Management API has no legacy path: before 5.0.0 its routes were dev-tools routes under `/api/v1` with other tokens, and those answer 404.

Token types, values and checks: [Auth Tokens](auth-tokens.md). Neither API accepts the app's session cookie, and neither needs `X-Requested-With`. JSON request bodies are limited to 5 MB (Fastify `bodyLimit` in `apps/server/src/app.factory.ts`), so a whole space's schemas fit in one push, and to 100,000 values (`REQUEST_MAX_VALUES`: every text, number, list and object counts as one); more is a 413, see [JSON bodies](server/architecture.md#json-bodies). Responses are gzip/deflate-compressed above 1 KB (`@fastify/compress`).
---

## CDN API

### Routes (`contents`, `translations` and `assets` CDN controllers)

Content delivery with cache-busting and asset transformation. All content/translation endpoints follow the [`cv` redirect pattern](cdn-caching.md).

| Method | Path                                           | Auth                                              | Query params                                                          |
|--------|------------------------------------------------|---------------------------------------------------|-----------------------------------------------------------------------|
| `GET`  | `/api/cdn/v1/spaces/:spaceId/translations/:locale` | `public`; `version=draft`: `preview`              | `cv`, `version`, `token`                                              |
| `GET`  | `/api/cdn/v1/spaces/:spaceId/links`                | `public`; `version=draft`: `preview`              | `cv`, `version`, `kind`, `parentSlug`, `excludeChildren`, `token`     |
| `GET`  | `/api/cdn/v1/spaces/:spaceId/contents/slugs/*slug` | `public`; `version=draft`: `preview`              | `cv`, `locale`, `version`, `resolveReference`, `resolveLink`, `resolveAsset`, `token` |
| `GET`  | `/api/cdn/v1/spaces/:spaceId/contents/:contentId`  | `public`; `version=draft`: `preview`              | `cv`, `locale`, `version`, `resolveReference`, `resolveLink`, `resolveAsset`, `token` |
| `GET`  | `/api/cdn/v1/spaces/:spaceId/assets/:assetId`      | None (public)                                     | `w`, `h`, `q`, `f`, `fit`, `thumbnail`                                |
| `GET`  | `/api/cdn/v1/spaces/:spaceId/assets/:assetId/original` | None (public)                                 | *(none — a transform param is rejected with 400)*                     |
| `GET`  | `/api/cdn/v1/spaces/:spaceId/assets/:assetId/download` | None (public)                                 | *(none — a transform param is rejected with 400)*                     |

**Notable behaviors:**

- **Published vs draft** — Published documents and translations are read from the `content_snapshots` / `translation_snapshots` rows written on publish. A draft (`?version=draft`) is a snapshot too, built from the live rows on the first draft request after a change, so a draft exists for every document, even one never saved after import. The documents of a space share one `cv` per version, so a resolved reference, link or asset is as fresh as the document itself; translations have one per locale and version ([CDN & Caching](cdn-caching.md#content-cv-one-for-the-documents-of-a-space)).
- **`/links`** — Lists every folder and the **published** documents; with `version=draft` (which needs a preview token, like a document draft) every folder and document. Each list answers to its own `cv`. Firebase listed every document and ignored `version`, so a preview site on an SDK from before 5.0.0 (whose `getLinks()` never sends `version`) now lists published documents only; `@localess/client` for 5.0.0 sends `version=draft` when the client is created with `version: 'draft'`, or per call. The generated OpenAPI documents the parameter.
- **`version`** — `published` (the same as leaving it out) or `draft`; only `draft` needs a preview token. Any other
  value (empty, `Draft`, repeated) answers `400` "Unsupported version" before the token is looked up, cached for an hour.
  Until 5.0.0 any value needed a preview token and anything but `draft` served published.
- **On/off parameters** (`resolveReference`, `resolveLink`, `resolveAsset`, `excludeChildren`, `thumbnail`) — one rule,
  `parseQueryFlag` in `infra/http/v1/query-flag.ts`: absent or `false` is off, bare (`?resolveLink`) or `true` is on, any
  other value (`1`, `TRUE`, repeated) answers `400`, cached for an hour. The `cv` redirect writes an on flag as `=true` and
  drops an off one, so the spellings share a cache entry. Until 5.0.0 `resolve*` and `excludeChildren` were on only for
  `true` (a bare flag did nothing) and `thumbnail` for any value, `thumbnail=false` included.
- **Locale fallback** — If the requested locale doesn't exist in the space, or was never published, the space's
  `defaultLocale` is served. The `Content-Language` header names the locale served, on translations and contents (a
  document's body also has it in `locale`); it is CORS-safelisted, so a site's script can read it.
- **`kind`** (on `/links`) — `document` or `folder`; any other value answers `400` (it used to return the whole list,
  unfiltered).
- **`resolveLink=true`** — Expands cross-content link IDs to `ContentMetadata` objects, taken from the `/links` list of the
  same version: a published read resolves folders and published documents only, a draft every item. A link to a
  document never published (or deleted) is left out, so a public token never sees its name or slug.
- **`resolveReference=true`** — Inlines referenced content documents at the resolved locale.
- What a document points to (the ids `resolveLink`, `resolveReference` and `resolveAsset` look up) is stored with it and
  worked out by the server from the data on every save (`contentRefs` in `@localess/shared`); a field left empty
  points to nothing. A map asked for is always in the answer, `{}` when nothing resolves; one not asked for is left out.
  A page can tell the two apart: the SDKs take a map from the Visual Editor's live edits only when the page asked for it.
- **`resolveAsset=true`** — Expands referenced asset IDs to full asset metadata via `ContentDeliveryService.resolveAssets()` (`apps/server/src/modules/contents/services/content-delivery.service.ts`). References are asset UUIDs (an import from Firebase rewrites them).

Space, document and asset ids are UUIDv7s; `GET /links` is keyed by UUID.

Old asset URLs of a space imported from Firebase keep working: on the three asset routes only, the space may be given by its Firestore id (its import run's `firebase_imports.source_space_id`) and the asset by its Firestore id (`assets.legacy_id`); the route answers `301` (cached a year) to the same URL with the asset's UUID, query kept, so links in customer sites, CDNs and emails keep working once the old host points at this install. Every other route takes UUIDs only.
- **Asset transforms** — Uses Sharp for images (`w`/`h`/`q`/`f`/`fit` params). Supported output formats (`f`): `webp`, `jpeg`, `png`, `avif`. SVG is passed through unsized; animated GIF/WebP are resized with all frames preserved. Video + `w` + `thumbnail` extracts a frame with FFmpeg then resizes with Sharp.
- **No implicit format conversion, but quality is normalised** — `f` is the only thing that changes an image format. A bare request keeps the stored format yet still re-encodes a still raster at that format default quality: a q95 upload measured 587KB and returned 219KB. GIF, SVG, video and animations are served as stored. Passing `f=webp` or `f=avif` is the recommended way to cut transfer size further.
- **JPEG uses the mozjpeg encoder** — trellis quantisation, overshoot deringing and optimised scans, which produce a measurably smaller file at the *same* quality value (~20% on a test source) for roughly 5x the encode time. Worth it here because encoding happens once per URL at the CDN — the response is served under a 365-day TTL, while the saved bytes are paid on every hit.
- **`q` is not defaulted by the endpoint** — it is **rejected** outside `1–100` rather than clamped, and when omitted nothing is passed to the encoder, so each format applies its own calibrated default: JPEG and WebP 80, AVIF 50, PNG lossless. A quality number is not portable between codecs, which is why one flat value is not imposed on all of them. An explicit `q` always wins.
- **`fit` param** — `cover` (default) · `contain` · `inside` · `outside` · `fill`. **Ignored unless both `w` and `h` are present**, since Sharp preserves aspect ratio with a single dimension. `contain` pads: transparent for `png`/`webp`/`avif`, opaque white otherwise (a transparent pad would flatten to black on a JPEG).
- **Invalid `f` or `fit`** — returns `400 invalid-argument` naming the accepted values. An empty value (`?f=`) counts as absent, not invalid. The `400` is sent with `Cache-Control: public, max-age=3600` so a bad URL can be served from a CDN or caching proxy instead of reaching the server again; the TTL is deliberately short because the accepted value set can grow with an upgrade.
- **`thumbnail` param** — Collapses an animated WebP/GIF to its first frame, and extracts a video frame via FFmpeg (requires `w`). Has no effect on other image types. Since animations now resize with every frame intact, `thumbnail` is how you ask for a *still* rather than how you make resizing work.
- **EXIF orientation is applied** — Sharp strips the orientation tag on re-encode, so a rotated source is baked into the pixels. Without it a portrait phone photo returned landscape with its aspect ratio transposed.
- **Embedded colour profiles are carried through** — via `keepIccProfile()`. Sources without one gain nothing; tagging every response as sRGB would add ~506 bytes each.
- **`/original` and `/download`** — serve the stored bytes exactly as uploaded, inline and as an `attachment` respectively. Since a bare transform request re-encodes, these are the only way to retrieve the original file. Neither enters Sharp, and both reject `w`/`h`/`q`/`f`/`fit`/`thumbnail`/`download` with `400` rather than ignoring them.
- **Removed in v4** — the `?download` flag and `f=original`. Both return `400` with a message naming the replacement route. Responses already cached under the old spellings keep serving for the remainder of their 365-day TTL.

#### Asset resize combinations (`w` / `h`)

Sharp is called as `resize(width ?? null, height ?? null, { fit })`, defaulting to `cover` when `fit` is not given.

| `w` | `h` | Behavior                                                                                                                   |
|-----|-----|----------------------------------------------------------------------------------------------------------------------------|
| ✓   | —   | Scale to width, height auto — aspect ratio preserved, no crop                                                              |
| —   | ✓   | Scale to height, width auto — aspect ratio preserved, no crop                                                              |
| ✓   | ✓   | Controlled by `fit`, default **`cover` crop** — fills the exact box, excess edges cropped. See the `fit` table below |
| —   | —   | No resize — only format/quality re-encoding if `f`/`q` provided                                                            |

#### Asset `fit` modes

Only applied when **both** `w` and `h` are present. Examples are a 200×100 source into a 50×50 box.

| `fit` | Behavior | 200×100 → 50×50 |
|---|---|---|
| `cover` *(default)* | Fill the box, crop the overflow | 50×50, sides cropped |
| `contain` | Fit inside the box, pad to the exact box | 50×50, padded |
| `inside` | Shrink to fit inside the box, no pad, no crop | 50×25 |
| `outside` | Cover the box without cropping; may exceed it | 100×50 |
| `fill` | Stretch to the exact box, aspect ratio not preserved | 50×50, distorted |

`cover` remains the default deliberately: changing it would reshape every existing `?w=&h=` URL and
invalidate every cached URL and rendition. **`inside` is usually what a CMS thumbnail wants** — opt into it explicitly.

**Breaking change — invalid `f` now returns 400.** Previously an unrecognised `f` was silently
ignored and the untransformed image was returned; it now returns `400 invalid-argument`, matching
`fit`. A typo in a format no longer fails quietly.

**Special cases:**
- `image/svg+xml` — always passed through; `w`/`h`/`f` are ignored
- Animated WebP or GIF on a **bare** request — served as stored; re-encoding every frame is the most expensive thing the endpoint could do, and the pixel cap would turn a plain `<img src>` into a `400`
- Animated WebP or GIF **with** a transform — resized with all frames preserved; `f=webp` converts GIF to animated WebP. Rejected with `400` above `MAX_ANIMATED_PIXELS` (12 Mpx total)
- Animated WebP or GIF **with** `thumbnail` — first frame extracted, then `w`/`h`/`f` apply normally

---

## Management API

`Authorization: Bearer mgt_…` on every route (`spaces`, `schemas` and `translations` management controllers). Every response, errors included, is `Cache-Control: no-store` (set by the guard, and by an `onSend` hook in `apps/server/src/infra/http/response-headers.ts` for errors answered before it: invalid JSON, an unsupported content type, an oversized body, an unknown route); the token is read from the database on every request.

| Method | Path                                                  | Body / Response |
|--------|-------------------------------------------------------|-----------------|
| `GET`  | `/api/management/v1/spaces/:spaceId`                      | `{ id, name, locales, defaultLocale, createdAt, updatedAt }` — `locales` in the space's order; `defaultLocale` was `localeFallback` before the self-hosted version |
| `GET`  | `/api/management/v1/spaces/:spaceId/open-api`             | OpenAPI 3.0 JSON spec generated from schemas |
| `GET`  | `/api/management/v1/spaces/:spaceId/schemas`              | `SchemaExport[]` (id + type-specific fields, no timestamps) |
| `POST` | `/api/management/v1/spaces/:spaceId/schemas`              | `zSchemaPush` → `SchemaPushResponse` (schema push, below): creates and updates; deletes what `deleteUnused` names and nothing uses |
| `GET`  | `/api/management/v1/spaces/:spaceId/schemas/deprecated`   | `SchemaDeprecation[]` (below): what still uses the deprecated schemas, fields and enum values. Since 5.4.0 |
| `POST` | `/api/management/v1/spaces/:spaceId/schemas/losses`       | `zSchemaPush` → `SchemaPushLosses[]` (below): what that push would take off the website; writes nothing. Since 5.4.0 |
| `POST` | `/api/management/v1/spaces/:spaceId/schemas/left-out`     | `zSchemaPush` → `SchemaLeftOut[]` (below): the schemas of the space that push does not have, and what uses each; writes nothing. Since 5.4.0 |
| `GET`  | `/api/management/v1/spaces/:spaceId/translations/keys`   | `string[]`: every key of the space, in byte order, whatever its form. `404` for an unknown space |
| `GET`  | `/api/management/v1/spaces/:spaceId/translations/:locale` | `Record<string, string>`: the values stored for `locale`, **without** fallback filling (keys with no or an empty value are absent); used by `localess translation pull`, `diff` and `push`. `400` for a locale not in the space. Any query parameter is ignored (`?version` was removed before 5.0.0: read the CDN API for the file sites are served) |
| `POST` | `/api/management/v1/spaces/:spaceId/translations/:locale/create` | `zTranslationValuesCreate` → `TranslationActionResponse` (translation actions, below) |
| `POST` | `/api/management/v1/spaces/:spaceId/translations/:locale/update` | `zTranslationValuesUpdate` → `TranslationActionResponse` |
| `POST` | `/api/management/v1/spaces/:spaceId/translations/delete`  | `zTranslationKeysDelete` → `TranslationActionResponse` |
Planned (not built yet): publishing translations from the API, see [Management API: what is planned](roadmap/management-api.md).

These were the dev-tools (`?token=` with `DEV_TOOLS`) and manage (`X-API-KEY`) routes under `/api/v1`; the old URLs now answer 404. `GET …/translations/:locale/values` lost its `/values` suffix. A space that is being imported (or whose import failed) answers `503` here too, but only after the token is checked: a caller without the space's management token gets the usual 401 and learns nothing about the import. (On the CDN API the 503 comes first, from the `space-id.ts` hook.)

> **Breaking change (v3.3):** `GET /schemas` previously returned `Record<schemaId, Schema>` with raw Firestore timestamps. It now returns a `SchemaExport[]` array — the same shape the push endpoint accepts.

### Versions: `X-Localess-Version` and `426`

Two ways for a client and a server of different versions to find out. The `426` is for the Management API only: websites
of any age read the CDN API.

**The server names its version.** Every response of the server (each API, the UI, errors) carries two headers, set by one
hook, `response-headers.ts`. Only the App API's event streams go without: they are written past the hooks.

| Header | Value | Read by |
|---|---|---|
| `X-Localess-Version` | the release, `version` in `apps/server/package.json` (`5.0.0`) | `@localess/cli` |
| `X-Localess-Build-Time` | when it was built, ISO 8601 in UTC (`2026-12-28T10:15:00.000Z`); missing when it runs from source | the UI, to ask for a reload ([`AppUpdateService`](frontend-architecture.md)) |

- The version is the release, not the `BUILD_VERSION` shown in the app, which a self-built image can set to any text.
- On the CDN API a cache may still hold an answer of the release before, headers included ([caching](cdn-caching.md)).
  Don't read the running version there.
- `@localess/cli` compares the version with the one a command needs in the first answer it gets, and stops when Localess
  is older. A newer Localess, a newer major included, is fine: what `/api/management/v1` answers stays compatible, and a
  big breaking change gets a `/v2`.

**An endpoint can refuse an old client.** The CLI names itself on every request, `X-Localess-Agent: Localess-CLI-Client` and
`X-Localess-Agent-Version: 5.0.0`. A controller that an older CLI would get wrong names the oldest one it answers,
`@ManagementToken({ minimumCliVersion })`, and refuses the others once the token is checked, before doing anything:

```
HTTP/1.1 426 Upgrade Required
```

```json
{
  "message": "This endpoint needs Localess-CLI-Client 5.4.0 or later",
  "status": "FAILED_PRECONDITION",
  "details": { "agent": "Localess-CLI-Client", "minimumVersion": "5.4.0" }
}
```

- `minimumVersion` is `major.minor.patch`; a pre-release CLI counts as its version (`5.4.0-dev.1` as `5.4.0`). The CLI
  prints the npm command to update to it. CLIs from 5.0.0 on understand this answer.
- Only a request that names that agent and a lower version is refused. One without the headers, or from another client
  (`curl`, a script), is served: this helps people update, it does not protect anything.
- No `Upgrade` header is sent, although HTTP asks for one with a `426`: it names a protocol to switch to, and proxies act on it.
- **Every schema route needs CLI 5.4.0** (`/schemas`, `/schemas/…`, `/open-api`; since Localess 5.4.0), so `schema pull`, `diff`,
  `push` and `type generate`. An older CLI does not know `deprecated`: its pull leaves it out of the code, and its push
  then took it off in the space without a word. The space and the translations answer any CLI. The other way around, CLI
  5.4.0 needs Localess 5.4.0 for the same commands.

### Translation actions (`POST …/translations/…`)

Three writes, one operation each, by explicit keys. The caller (the CLI's `translation push`) reads the keys and the
stored values, compares them with its file and sends only what it plans to change; `--dry-run` stops before sending, so
there is no server-side dry run.

| Route                          | Body                         | Writes                                                                 | Skips                                                     |
|--------------------------------|------------------------------|------------------------------------------------------------------------|-----------------------------------------------------------|
| `…/translations/:locale/create` | `{ values: { key: value } }` | New keys with a value in `:locale` only                                | Keys the space has (with or without a value in `:locale`), a key created concurrently |
| `…/translations/:locale/update` | `{ values: { key: value } }` | `:locale`'s value of existing keys, whether it differs or is missing   | Keys the space doesn't have, values equal to the stored one |
| `…/translations/delete`         | `{ keys: string[] }`         | Whole keys, with their values in every locale                          | Keys the space doesn't have                               |

**Validation, before any write** (`400 invalid-argument`, nothing written, nothing fired):

- the body (`Bad request body`, the problems in `details.issues`: `{ path, message }` each): every value a non-empty string of at most 10,000 characters
  (an empty value would be stored, then left out of the stored-values read, so the CLI would fill it again on every
  run; clearing a value is not an action), `keys` a non-empty list of non-empty strings;
- `create` / `update`: `:locale` one of the space's locales (`Locale not supported by this space`);
- `create`: every key within the key rule (`Invalid translation keys`, `details: { keys }`; see
  [translations.md](features/spaces/translations.md#keys-and-values)). `update` and `delete` take existing keys
  whatever their form: keys imported from older installs may not follow today's rule.

`{ values: {} }` is a valid no-op. An unknown field is ignored (the bodies are tolerant, like the import files).

**Response (`TranslationActionResponse`), always `200`:**

```typescript
{
  message: string;   // "1 key created", "2 keys updated", "No keys deleted"
  keys: string[];    // what was written, in the order sent
  skipped: string[]; // what was sent but not written, in the order sent
}
```

**Side effects:** each request is one transaction. Keys are written in key order, so two requests sharing keys wait
for each other instead of deadlocking; inserts and deletes go in chunks of 1,000 keys (a query carries at most 65,535
parameters), an update is one statement per key. When something was written it drops the space's draft translation snapshots (the next draft request
builds them under a new `cv`), publishes one `translations` change event, and dispatches one `translation.changed`
webhook after commit. When everything was skipped: no event, no webhook.

### Schema push (`POST …/schemas`)

Synchronous schema write used by `@localess/cli`'s `schema push`. It **creates and updates**: schemas the push
leaves out are kept, but for those `deleteUnused` names and nothing uses ([below](#schemas-a-push-leaves-out-post-schemasleft-out)). There is no server dry run: the CLI diffs and checks
against `GET …/schemas` and sends nothing with `--dry-run`.

**Request body (`zSchemaPush`, strict):**

```typescript
{
  schemas: SchemaExport[]; // the shape `GET …/schemas` answers; [] is a no-op
  acceptedLosses?: SchemaPushLosses[]; // what it may take off the website (below); left out: nothing
  deleteUnused?: string[]; // names of schemas that are not in `schemas`, up to 1,000, to delete with the push unless used (below)
}
```

A field's `required`, `translatable` and `deprecated` are stored only when `true`: `false` is the same as left out, and no change. So are
an empty text, `fileType: 'any'`, and a `deprecatedDescription` without `deprecated: true`.

A body that breaks a rule is refused with `400 invalid-argument "Bad request body"` and `details: { issues: { path,
message }[] }`, one per problem (`path`: `['schemas', 0, 'fields', 2, 'source']`). So is any other key, the pre-5.0.0 `type` (`upsert` / `sync`) and
`dryRun` included. Push also rejects (400
`invalid-argument`) a `schema`/`schemas` field whose `schemas` list is missing or empty — the editor could add no block
to it, a label with spaces, a range no value can satisfy (`Field minValues (3) is greater than maxValues (1): no value can
satisfy both`; a negative or fractional length or count; a `minDate` or `maxDate` that is not a date in its field's format, or the wrong way round), a field that is `deprecated` and `required` (`A deprecated field can't be required: remove required`), and an enum value that is not valid or is used twice. A schema name that breaks the
[name rule](features/spaces/schemas.md#dialogs), a name whose type name starts with `Localess` included (`Schema names
starting with Localess are reserved`), is refused too. Returns `404 not-found` when the space does not exist.

**Checks** (before any write; any error answers `400 failed-precondition "Referential integrity check failed"` with
`details: { errors: string[] }` and writes nothing):

- A schema keeps its type, as in the app: `Schema 'card': its type is node and can't change to root. Use a new name, or delete the schema in the app first.`
  Documents need a root schema, `schema`/`schemas` fields a node and `option`/`options` fields an enum, and schemas
  outside the push that use it are not checked again. To change a type, delete the schema in the app and push it again.
- Created and updated schemas keep the rules across fields, checked against the schemas as the push leaves them
  (`Schema 'page': field 'hero' allows 'gone', which does not exist`): unique field names, a previewable
  `previewField` among them, `schemas` naming node schemas, `source` an enum.
- A new schema takes a type name (its name in PascalCase) no other schema of the space or the push takes, in any case:
  `Schema 'HeroCard' takes the type name HeroCard, as the schema 'hero-card' does: use another name`.
- Not too many schema changes of the space are waiting already: past 50 it answers `503`, and nothing was changed.
- Documents lose nothing by it that `acceptedLosses` does not name ([below](#what-a-push-takes-off-the-website-post-schemaslosses)).
- In the write transaction the schemas the written fields refer to are locked (`lockSchemaReferences`); one renamed,
  deleted or retyped in the app since the plan answers the same 400 (`Schema 'gone' was renamed or deleted meanwhile`), as does a new schema whose name
  (`Schema 'card' was created meanwhile`) or type name was taken since the plan.

**Response (`SchemaPushResponse`):**

```typescript
{
  message: string; // "Created 1, updated 2 schemas (5 unchanged)"
  counts: { created: number; updated: number; unchanged: number; deleted: number };
  ids: { created: string[]; updated: string[]; deleted: string[] }; // schema names, in the order of the push; `deleted` by name
  kept: SchemaLeftOut[]; // the ones of `deleteUnused` that something uses, and what
}
```

Upserts write only what changed (`isSchemaChanged`, key-order-insensitive), preserve `createdAt`, and
clear absent optionals. Each push is one Postgres transaction, written through `applySchemaPushPlan()`
(`apps/server/src/shared/queries/schema.query.ts`) in
`SchemaRepository.applyPushPlan`. When it created, updated or deleted any schema it publishes **one** `schemas` change event
without an id, so every open schema view refetches: the space's schema list (`SpaceStore`), the
Schemas page and any open schema editor. A push that changes nothing writes nothing and publishes nothing. There is no
schema webhook. It moves no content `cv` (a content draft keeps the schemas it was built with until its document
changes). It answers `200` (not Nest's POST default of `201`), as the Express app did.

### What a push takes off the website (`POST …/schemas/losses`)

Takes the body of the push, writes nothing, and answers each schema that loses something once the **whole** push is applied,
by name; `[]` when nothing is lost.

```typescript
{
  id: string; // the schema's name
  losses: ((
    | { reason: 'field-removed' | 'kind-changed' | 'kind-mismatch' | 'untranslated' | 'translations-restored' | 'source-changed'; field: string }
    | { reason: 'schema-unlisted'; field: string; schema: string } // the node no longer allowed
    | { reason: 'value-removed'; value: string } // `id` is the enum
  ) & {
    documents: { count: number; first: { name: string; fullSlug: string }[] }; // the first five by path
  })[];
}[]
```

What each reason means and what counts:
[how a loss is found](roadmap/schema-usage-in-blocks.md#part-2-nothing-leaves-the-site-unasked-done), as in the schema editor. A
body that breaks a rule is refused as the push refuses it (`400`), an unknown space is a `404`. Problems only the push checks
(a type change, a missing reference) are not reported here. A Localess before 5.4.0 answers `404`: it does not know
`deprecated` fields either, and drops the keys from a push.

**The push names what it accepts.** `acceptedLosses` in the body of `POST …/schemas` is this answer, sent back (the `documents` are
ignored). When documents lose anything else by the push, it is refused and nothing is written:

```json
{
  "status": "FAILED_PRECONDITION",
  "message": "The push takes content off the website: deprecate what goes instead, or accept it with @localess/cli 5.4.0 or later",
  "details": {
    "errors": ["Schema 'page': field 'teaser' goes, with content in 1 document: Home (home)"],
    "losses": [{ "id": "page", "losses": [{ "reason": "field-removed", "field": "teaser", "documents": { "count": 1, "first": [{ "name": "Home", "fullSlug": "home" }] } }] }]
  }
}
```

Two reasons take nothing away, `kind-mismatch` (the old value is served as it is, though its field expects another kind) and
`translations-restored` (an old translation replaces what is shown now); a push with only those has its own `message`.

**Since 5.4.0**: earlier, a push was written whatever it took off the site. A CLI before 5.4.0 is refused altogether ([426](#versions-x-localess-version-and-426)).

### Schemas a push leaves out (`POST …/schemas/left-out`)

Takes the body of the push, writes nothing, and answers every schema of the space that `schemas` does not have, in byte order of the name,
with what uses it once the push is applied:

```typescript
{
  id: string; // the schema's name
  usage: {
    fields: { schema: string; field: string }[]; // of schemas that stay: they allow it, or take their options from it
    contents: { count: number; first: { name: string; fullSlug: string }[] }; // documents made from it; the first five by path
    blocks: { count: number; first: { name: string; fullSlug: string }[] }; // documents with a block of it
  };
  onlyWith: string[]; // the other schemas left out, unused too, that name this one: it goes only together with them
}[]
```

One whose three are empty can be deleted, by naming it in the push's `deleteUnused`. Two that only use each other count as unused, and name each other in
`onlyWith`: asked for alone, each is in use by the other. A block counts also where the push itself takes its field away, so its schema can go with a later push only.
**A schema in use is never deleted**, whatever `acceptedLosses` says: it is answered in `kept`, and the push is written all the same. The usage is counted
again in the transaction that writes, once the documents being saved are. A name that is not in the space (any more) is left out of the answer; one that is
also in `schemas` is a `400`. An unknown space is a `404`, and so is every request to a Localess before 5.4.0, which refuses `deleteUnused` too.

### What is deprecated (`GET …/schemas/deprecated`)

A schema, a field and an enum's value can have `deprecated: true` and a `deprecatedDescription` (up to 250 characters), in `GET
…/schemas` and in a push alike: [what it means](roadmap/schema-usage-in-blocks.md#part-4-deprecated-schemas-enums-and-enum-values-done).
A push
stores the description only of what is `deprecated`. This answers what still uses them, of every schema that is deprecated or has a deprecated field or value, in byte order of the
name; `[]` without one, `404` for an unknown space.

```typescript
{
  schema: string; // its name
  // Only of a deprecated schema: a root's documents or a node's with such a block (0 for an enum), and the fields of other
  // schemas that allow it or take their options from it. Both 0: it can be deleted.
  usage?: { documents: number; fields: number };
  fields: { name: string; documents: number }[]; // the deprecated ones; the documents that lose content without it
  values: { value: string; documents: number }[]; // the same of an enum's deprecated values
}[]
```

---

## Request checks

### Ids (both APIs)

The token guards check `spaceId`, `contentId` and `assetId` first (`assertValidIdParams()` in `apps/server/src/infra/http/v1/v1-request.ts`; asset routes call `validIdParams()`). A value that doesn't match `^[A-Za-z0-9_-]{1,128}$` (`apps/server/src/infra/http/v1/id-param.ts`) gets `400 invalid-argument` — on the CDN with `Cache-Control: public, max-age=3600` (`CACHE_BAD_REQUEST_MAX_AGE`), on the Management API `no-store` — so a bad ID never reaches the token check, a query or a storage key.

The check dates from the Firebase era, when IDs were spliced into Firestore and Storage paths and `GET /contents/X%2Fdraft?cv=…` could serve the **unpublished draft** file under a public token. IDs are now bound SQL parameters, but asset IDs still form storage keys (`spaces/{spaceId}/assets/{assetId}/{original_name}`), so the check stays.

Two more guards back it up:

- `assertPathSegment()` (same file) lets path builders refuse IDs that reach them from stored data.
- Reference resolution skips a stored reference ID that isn't well-formed instead of failing the response.

### Tokens

- **CDN:** `@CdnToken({ published, draft, reason })` → `CdnTokenGuard`: `?token=`, pattern and checksum, a cached lookup by hash (5 minutes, dropped by `tokens` change events), then the type the request needs (`draft` for `version=draft`). An invalid `version` answers 400 first. A `mgt_` value is refused before any lookup.
- **Management:** `@ManagementToken()` → `ManagementTokenGuard`: `Authorization: Bearer` (scheme in any case, one value), a management token found by hash in this space, uncached.

See [Auth Tokens](auth-tokens.md#checks).

---

## Error Responses

Errors keep the body the Firebase-era `HttpsError.toJSON()` produced, `{ details?, message, status }`, now written by `sendV1Error()` (`apps/server/src/infra/http/v1/v1-response.ts`).

Guards throw `V1Error` and `V1ExceptionFilter` writes the same body (`apps/server/src/infra/http/v1/v1-error.ts`).

**401 Unauthenticated** — same generic body for a missing, malformed or checksum-broken token and for a well-formed token that doesn't exist in the space, so the response never reveals which case occurred:

```json
{ "message": "Missing or invalid API token", "status": "UNAUTHENTICATED" }
```

A link the app opened (`?token=tmp_…`, [temporary tokens](auth-tokens.md#temporary-tokens)) whose token has expired (an hour at most), or whose user no longer writes contents in the space, answers 401 with the message "This link has expired. Open it again from Localess."

On the CDN, a management token in `?token=` gets `details: { "hint": "Management tokens go in the Authorization header on /api/management/v1." }`. On the Management API every 401 carries `WWW-Authenticate: Bearer`.

**403 Permission Denied** (CDN only) — `details` names the token types that would have satisfied the check and why:

```json
{
  "message": "Token type not allowed for this request",
  "status": "PERMISSION_DENIED",
  "details": {
    "requiredTypes": ["preview"],
    "reason": "This request asks for `version=draft`, which requires a preview token.",
    "hint": "Use a token of one of the required types."
  }
}
```

---

## Token Types Reference

| Type         | CDN API (`?token=`)                | Management API (`Authorization: Bearer`) |
|--------------|------------------------------------|------------------------------------------|
| `public`     | Published content and translations | No                                       |
| `preview`    | Published and drafts               | No                                       |
| `management` | No                                 | Every route                              |

Tokens are not imported from Firebase; a new space has none. See [Auth Tokens](auth-tokens.md).

---

## Implementation Files

| File                                                     | Purpose                                                                                   |
|----------------------------------------------------------|-------------------------------------------------------------------------------------------|
| `apps/server/src/modules/contents/controllers/content.cdn.controller.ts` | CDN — links, documents by slug and id, `resolve*` options                                  |
| `apps/server/src/modules/translations/controllers/translation.cdn.controller.ts` | CDN translations                                                                 |
| `apps/server/src/modules/translations/controllers/translation.management.controller.ts` | Management — keys, stored values, translation actions                     |
| `apps/server/src/modules/assets/controllers/asset.cdn.controller.ts` | CDN — asset delivery (transformed, original, download): ETag/304, Range, headers          |
| `apps/server/src/modules/schemas/controllers/schema.management.controller.ts` | Management — OpenAPI, schema export, what is deprecated, schema push with its losses and the schemas it leaves out |
| `apps/server/src/modules/spaces/controllers/space.management.controller.ts` | Management — space metadata                                                        |
| `apps/server/src/auth/token-auth.decorators.ts`, `apps/server/src/auth/guards/` | `@CdnToken`, `@ManagementToken` and their guards                                 |
| `apps/server/src/infra/http/v1/`                                         | Shared plumbing: `v1-request.ts` (`assertValidIdParams`, `validIdParams`, `cv` redirects, `isDraft`), `v1-error.ts`, responses, Cache-Control, ID checks |
| `apps/server/src/modules/contents/services/content-delivery.service.ts`           | Published and draft documents, `resolveLinks`/`resolveReferences`/`resolveAssets`, links   |
| `apps/server/src/modules/translations/services/translation-delivery.service.ts` | Published and draft translation maps                                                      |
| `apps/server/src/modules/assets/utils/`                                  | `image-transform.ts` (`applySharpTransforms`, `ImageFormat`), ETags, asset query parsing, Range |
| `apps/server/src/auth/services/token-auth.service.ts`              | Token lookups by hash, the CDN's 5-min token cache invalidated by change events           |
| `apps/server/src/modules/assets/services/asset-delivery.service.ts` | Transform decisions, transforms, the platform thumbnail and preview                   |
| `apps/server/src/infra/http/v1/cache-control.ts`                 | Cache TTL constants                                                                       |
| `apps/server/src/infra/http/v1/v1-response.ts`                   | `sendV1Error()` error bodies                                                              |
| `packages/shared/src/` (`@localess/shared`, `@localess/shared/zod`) | `TokenType` enum, the `Token` model and zod request models                               |

Acceptance tests: `apps/server/test/v1-*.test.ts` (CDN, ported from the functions-era route tests) and `apps/server/test/manage-api.test.ts` (Management API).
