# Auth Tokens

> Related: [CDN & Caching](cdn-caching.md) · [Concepts](concepts.md) · [V1 API (CDN and Management)](v1-api.md) · [Design](roadmap/api-token-types.md)

## Overview

API tokens give programs access to one space. There are three types, and the type says where a token is used:

| Type | Prefix | API | Sent as | Can do | Exposure |
|---|---|---|---|---|---|
| `public` | `pub_` | CDN API (`/api/cdn/v1`) | `?token=` | Published content, links and translations | Safe in browser code: websites, apps, static builds |
| `preview` | `prv_` | CDN API (`/api/cdn/v1`) | `?token=` | Published and drafts (`?version=draft`) | Preview sites, the Visual Editor, staging; not a production site |
| `management` | `mgt_` | Management API (`/api/management/v1`) | `Authorization: Bearer` | The space, schemas (pull, push, OpenAPI), translation keys, values and actions | Secret: servers and CI only |

On the CDN a `preview` token can do everything a `public` one can. The CDN refuses management tokens (before any lookup: a
management value doesn't belong in a URL), and the Management API accepts only management tokens. There is no cookie-based
auth on either API (the app's session cookie is not accepted).

The type never changes after creation (the prefix would lie); to use a token another way, create a new one. Regenerating
keeps the type.

A new space has one token, its [system token](#the-system-token); a website, a preview site and the CLI each get one of their
own. Tokens are **not** imported from Firebase.

### The system token

*Links*, *Draft JSON* and *Published JSON* in the app open the CDN API in a new tab, with a `preview` token the space keeps for
that: **System Preview Token** (`tokens.system`, at most one per space: `tokens_system_idx`).

- `POST /api/app/spaces/:spaceId/preview-token` (`CONTENT_WRITERS`) answers `{ token }`, its current value, and creates the token
  when the space has none. An editor gets this value and not the token list.
- The list (Space Settings → Access Tokens) shows it with a *System* badge and without its value: it is not for websites. It can be
  regenerated, which breaks no site; renaming or deleting it is a 409.
- Its `cache_ttl` is 0, so a link opened right after a save shows the save.
- It is written with every new space by the `createSystemToken` data rule (`apps/server/src/shared/data-rules/space-tokens.ts`):
  spaces, the first admin's starter space, the Firebase import. A space from before it gets one when a link is first opened; its
  *Auto Generated Preview Token* stays an ordinary token, since sites may use it.

---

## Token values

`<prefix>_<32 random base62><6-character checksum>`, 42 characters, pattern `^(pub|prv|mgt)_[A-Za-z0-9]{38}$`
(`apps/server/src/shared/utils/api-token-format.ts`):

- The random part is about 190 bits (`crypto.randomInt` over base62).
- The checksum is `zlib.crc32` of `<prefix>_<random>`, in base62, left-padded to 6 characters. A mistyped or made-up value
  fails the pattern or the checksum and gets the usual 401 without a database query. Secret scanners (gitleaks, GitHub) can
  match `mgt_[A-Za-z0-9]{38}`.
- The prefix only routes those early rejections. What a token may do is always read from its row.

## Storage

```
tokens (id uuid, space_id, type, name, token, token_hash unique, hint, cache_ttl, system, created_at, updated_at)
```

- `type`: `public`, `preview` or `management` (check `tokens_type_check`).
- `token_hash`: `sha256(value)` (`hashToken()`); every lookup goes through it: `where space_id = $1 and token_hash = $2`.
- `token`: the value for `public` and `preview` tokens, so the app can show and copy it (the system token's is not listed);
  `null` for `management` tokens (check `tokens_token_check`). A management value is returned once, in the create or
  regenerate response, and never again: a leaked backup or a read-only SQL user can't use it.
- `hint`: the prefix and the last 4 characters, e.g. `mgt_…aB3x`, which the list shows.
- `cache_ttl`: CDN tokens only (check `tokens_cache_ttl_check`); 0–31536000 seconds, overriding the default `cv` redirect
  cache (`CACHE_REDIRECT_MAX_AGE_DEFAULT`, 60s); `0` disables it (`Cache-Control: no-cache`). See [CDN & Caching](cdn-caching.md).
- `system`: the space's own token, above; one per space, always a `preview` token (check `tokens_system_check`).
- `id` is a UUIDv7 used only by the App API and change events; it is never accepted as a token.

SHA-256 (not argon2) is enough: the values are random, not chosen by people, so the hash can't be guessed back, and a slow hash
would only slow every request.

Tokens are managed in the app (Space Settings → Access Tokens) through `/api/app/spaces/:spaceId/tokens`
(`SpaceTokenController` in `apps/server/src/modules/spaces/`, `SPACE_ADMINS`): one page (`SpaceTokenPageable`:
`?page=&size=&sort=&direction=`, sort `createdAt` (newest first by default), `updatedAt`, `name` or `type`; `?type=` one type;
`?search=` the name or the hint), get, create (`{ name, type, cacheTtl? }`), update (`{ name, cacheTtl? }`: no type), delete,
and `POST …/:tokenId/regenerate` (same row, id, type and name, new value). `:spaceId` and `:tokenId` are UUIDs; anything else,
an unknown space ("Space not found", checked first) or a token of another space answers 404. Change events (SSE) carry
the UUID only.

---

## Checks

Two guards, attached by decorators (`apps/server/src/auth/token-auth.decorators.ts`); the global `AuthGuard` skips routes
that carry them (and their requests need no `X-Requested-With`: they send no cookie).

**`@CdnToken({ published, draft, reason })`** → `CdnTokenGuard` (`auth/guards/cdn-token.guard.ts`):

1. Ids (`spaceId`, `contentId`, `assetId`), and `version` other than `published` or `draft` → 400.
2. `?token=`: a `mgt_` value → 401 with `details.hint` ("Management tokens go in the Authorization header on /api/management/v1.");
   bad pattern or checksum → 401.
3. Cached lookup by hash → 401 when unknown or not a CDN type.
4. The type the route needs: `draft` for `version=draft`, else `published` → 403 with `details.requiredTypes`.

**`@ManagementToken()`** → `ManagementTokenGuard` (`auth/guards/management-token.guard.ts`):

1. Every response `Cache-Control: no-store`.
2. Ids → 400.
3. `Authorization: Bearer <value>` (scheme in any case, exactly one value), a `mgt_` value, found by hash in this space,
   uncached → otherwise the same 401 with `WWW-Authenticate: Bearer`.
4. Only then: a space whose import from Firebase runs or failed → 503 (`Retry-After: 60`). The status stays hidden from a
   caller without the token.

Guards throw `V1Error`; `V1ExceptionFilter` writes the v1 body `{ details?, message, status }`. The accepted token is on
`request.apiToken` (`@CurrentToken()`).

---

## Token cache (CDN only, in memory, per server instance)

```typescript
// apps/server/src/auth/services/token-auth.service.ts
const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;  // 5 minutes
```

- Cache key: `{spaceId}:{sha256(value)}` (the value itself is never kept); each entry remembers the row's UUID. The
  space id is lowercased: Postgres matches a UUID in any case, so `/spaces/0190ABCD-…` finds the token too, and change
  events carry the stored (lowercase) id. Keyed by the URL's spelling, a revoked token kept working there for 5 minutes
  (fixed in 5.0.0).
- On a miss: `tokens` read, cached for the TTL; an unknown token drops the entry.
- **Invalidated through change events:** every token create/update/regenerate/delete emits a `tokens` change event (with the
  UUID) inside its transaction. Events travel over Postgres `LISTEN/NOTIFY`, so every instance drops the entry at once.
- The TTL remains as a backstop (events missed while a listener reconnects).
- The Management API never uses the cache.

> **Never log a raw query object.** CDN tokens arrive as `?token=`; use `redactQuery()` (`apps/server/src/infra/http/v1/log-redact.ts`).

---

## Implementation Files

- `packages/shared/src/models/token.model.ts` — `TokenType` and the `Token` type (shared by server and web)
- `apps/server/src/shared/utils/api-token-format.ts` — `newApiToken`, `parseApiToken`, `tokenHint`, `tokenColumns`
- `apps/server/src/shared/data-rules/space-tokens.ts` — `createSystemToken` (the space's system token)
- `apps/server/src/auth/token-auth.decorators.ts`, `auth/guards/` — `@CdnToken`, `@ManagementToken` and their guards
- `apps/server/src/auth/services/token-auth.service.ts` — lookups, the CDN cache and its invalidation; `auth/repositories/api-token.repository.ts`
- `apps/server/src/infra/http/v1/v1-error.ts` — `V1Error`, `V1ExceptionFilter`
- `apps/server/src/modules/spaces/` (`space-token.controller.ts`, `space-preview-token.controller.ts`, `space-token.service.ts`, `space-token.repository.ts`) —
  token management for the app, a sub-entity of the space like its locales and environments
- `apps/web/src/app/features/spaces/settings/tokens/` — the tokens page, the type choice cards, the show-once dialog
