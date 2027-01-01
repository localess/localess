# Webhooks

> Related: [Concepts](concepts.md) · [Publish Flow](publish-flow.md) · [Space Settings](features/spaces/settings.md)

Webhooks deliver HTTP POST notifications to external URLs when content or translation events occur in a space. Each webhook is scoped to a space, can subscribe to multiple events, and optionally signs payloads with HMAC-SHA256.

---

## Storage

```
webhooks       (id uuid, space_id, name, url, enabled, events text[], headers jsonb, secret, created_at, updated_at)
                — secret and each header value encrypted (see "Encrypted at rest" below); header names as they are
webhook_logs   (id uuid, webhook_id → webhooks on delete cascade, delivery fields, created_at)
                — execution history (one row each time an event is sent; pruned after `LOCALESS_WEBHOOK_LOG_DAYS`, see "Execution Logging")
```

Postgres tables defined in `apps/server/src/infra/database/schema.ts`. Enabled webhooks for an event are found with `events @> array[event]` among the space's webhooks (`WebhookDeliveryRepository.findTargets`; the only index is `webhooks_space_idx` on `space_id, name`, there is no GIN index on `events`).

**Access control:** Space Admins and Admins (`@RequireRole(SPACE_ADMINS)` on `WebhookController` and `WebhookLogController`; the `webhooks` route has `roleGuard(SPACE_ADMINS)`, the `webhooks` / `webhook_logs` events go to the same roles). Logs can't be changed through the API; only the server's dispatcher writes them.

App API (`apps/server/src/modules/webhooks/controllers/webhook.controller.ts`, the logs in `webhook-log.controller.ts`):

| Method | Path | |
|---|---|---|
| `GET` / `POST` | `/api/app/spaces/:spaceId/webhooks` | one page (`Page<Webhook>`, `zWebhookPageable`) / create |
| `GET` / `PUT` / `DELETE` | `/api/app/spaces/:spaceId/webhooks/:webhookId` | read / update / delete |
| `PATCH` | `/api/app/spaces/:spaceId/webhooks/:webhookId/status` | `{ enabled }` |
| `POST` / `DELETE` | `/api/app/spaces/:spaceId/webhooks/:webhookId/secret` | a new signing secret, answered once (`secret` in the webhook) / stop signing |
| `GET` | `/api/app/spaces/:spaceId/webhooks/:webhookId/logs` | one page (`Page<WebhookLog>`, `zWebhookLogPageable`), newest first |
| `POST` | `/api/app/spaces/:spaceId/webhooks/:webhookId/logs/:logId/resend` | sends the log's event again, waits for the answer: the new `WebhookLog` ([Send Again](#send-again)) |

The list is paged on the server ([Pagination](server/pagination.md)): `?page=&size=&sort=&direction=`, sorts `name`
(the default, case-insensitive), `enabled`, `updatedAt` (ties by id); `?enabled=true|false`; `?event=` (repeated: a
webhook listening to any of them); `?search=` (the name or the URL, case-insensitive contains). The logs too: sort
`createdAt` only (newest first by default, equal times by id); `?event=`, `?status=` (repeated: any of them); `?search=`
(the log id, case-insensitive contains).

Every route checks the space first: an unknown space is 404 "Space not found" (the list too), then "Webhook not found"; a `spaceId` or `webhookId` that isn't a UUID is 404. Request bodies are strict: an unknown field is a 400.

---

## Data Model

```typescript
interface Webhook {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  events: WebhookEvent[];
  headerNames?: string[];            // custom request headers: names only, never their values
  hasSecret: boolean;                // whether deliveries are signed
  secret?: string;                   // whsec_…: only in the answer that made it
  createdAt: string;  // ISO 8601
  updatedAt: string;
}
```

The signing secret (`webhooks.secret`) is made by the server and never typed: `POST …/webhooks` with `signed: true`, or
`POST …/:webhookId/secret` (a new one; the one before stops at once), answers it in `secret`, the only time it is shown.
Every other answer has only `hasSecret` (`toWebhook`, `shared/transformers/webhook.transformer.ts`, lists every field it
sends), so it doesn't reach the browser again, its dev tools or a proxy's logs. `DELETE …/:webhookId/secret` stops
signing. A request that sends `secret` is a 400.

Custom headers (an `Authorization` token for an API, a key for a purge endpoint) are credentials too: their values are
write-only. A webhook answers `headerNames` only. Create takes `headers: { name: value }`; update takes every header the
webhook keeps, a value replaces, `null` keeps the one it has, a header left out is removed (without `headers`, all are
kept). At most 20; a name is an HTTP token of at most 100 characters, a value one line of at most 2000 characters; a name Localess sets itself
(see [Destination restrictions](#destination-restrictions-ssrf-protection)) or one given twice (case-insensitive) is a 400,
and so is `null` for a header that has no value.

**Encrypted at rest.** The signing secret and each header value are stored encrypted with the server's secret key
(`LOCALESS_SECRET_KEY` or the generated `secret.key`, the key that also protects integration keys:
[Configuration](deployment/configuration.md#keys-saved-in-the-app)), so a database dump or backup doesn't give them away.
`shared/utils/webhook-secrets.ts` seals and opens them, each bound to its webhook and field (`webhook:<id>:secret`,
`webhook:<id>:header:<name in lower case>`): a value copied into another webhook or header doesn't decrypt, and a header
whose name only changes case keeps its value. They are decrypted only by `WebhookDispatcher`, just before a delivery; a
header kept on update (`null`) keeps its encrypted value. They follow a [key
rotation](deployment/updates.md#rotating-the-secret-key) like the integration keys (`SealedValueRepository`).

- Without a secret key on the server (data directory not writable and `LOCALESS_SECRET_KEY` unset), creating a signed
  webhook, a new secret or a header value is a `503` with the reason; a webhook without them works.
- When the server can't decrypt them (the secret key changed or was lost), a delivery sends nothing: it is logged as a
  `secret` failure, "create a new secret, or enter the headers again". The URL's query values are not encrypted (the
  list's search reads the URL); they are masked in answers and logs.
- The Firebase import encrypts them the same way; without a secret key it leaves them out, with a warning.

The URL's query values are masked the same way (`shared/utils/webhook-url.ts`): build and deploy hooks (GCP Cloud Build's
`…:webhook?key=…&secret=…`), revalidation routes (`?secret=…`) and automation tools put their credentials there. A webhook
answers `url` with every query value as `••••` (names kept), delivery logs store and show the URL that way, and the list's
search looks at the URL without its query. An update sends the URL back as answered: a `••••` keeps the stored value of
that parameter, a typed value replaces it; a `••••` with nothing stored (and any `••••` on create) is a 400. A secret in
the **path** (Netlify, Vercel or Slack hook URLs) can't be told apart from a plain path and is shown as it is.

### Events

| Event                   | Value                   | Triggered by                                      |
|-------------------------|-------------------------|---------------------------------------------------|
| `CONTENT_PUBLISHED`     | `content.published`     | `ContentService.publish()` (`POST …/contents/:id/publish`); `AssetService.replace()`, for each document whose published version got [another file](features/spaces/assets.md#replacing-a-file) |
| `CONTENT_UNPUBLISHED`   | `content.unpublished`   | `ContentService.unpublish()` (`POST …/contents/:id/unpublish`) |
| `CONTENT_CHANGED`       | `content.changed`       | Document data save, document metadata edit, a new slug or a move of a document or folder (one, with `previousFullSlug`; a folder's stands for everything under it), delete (one per deleted item, folders and their subtrees included), a file replaced in its draft |
| `TRANSLATION_PUBLISHED` | `translation.published` | `TranslationService.publish()` (`POST …/translations/publish`) |
| `TRANSLATION_CHANGED`   | `translation.changed`   | Every translation write through the app API (`TranslationService`: `create`, `update`, `updateLocale`, `rename`, `remove`, `removeAll`), translation import with changes, Translate Locale (one for the whole run, about ten seconds after its last step that wrote something), a Management API translation action (`POST /api/management/v1/spaces/:s/translations/:locale/create`, `…/:locale/update`, `…/translations/delete`) that wrote something (not when every key was skipped) |

Events are dispatched only **after** the transaction that caused them commits, and the request does not wait for delivery (`WebhookDispatcher.dispatch()` is fire-and-forget; shutdown waits for deliveries in flight).
---

## Payload

```typescript
type WebhookPayload = { spaceId: string; timestamp: string } & (   // timestamp: ISO 8601
  | { event: ContentWebhookEvent; data: { id: string; fullSlug: string; previousFullSlug?: string } }   // content.published / unpublished / changed
  | { event: TranslationWebhookEvent; data: {} }                             // translation.published / changed
);
```

Defined once in `@localess/shared` (`webhook.model.ts`); `WebhookDispatcher.dispatch` takes a content event with its
data, or a translation event without, so a caller can't pair them wrongly.

Content events send `data: { id, fullSlug }` (`ContentWebhookPayloadData`) — the content's ID and full slug. A `content.changed` for a new slug or a move also has `previousFullSlug`, the full slug before it, so a receiver can revalidate the old path. A folder publishes, unpublishes and moves as one event with the folder's slug: revalidate everything under it. Translation events send an empty `data` object.

---

## HTTP Request

Every webhook dispatch sends:

```
POST <webhook.url>
Content-Type: application/json
User-Agent: Localess-Webhook/1.0
webhook-id: <uuid>                  ← the event's, for this webhook: kept when it is sent again; the log's deliveryId
webhook-timestamp: <unix seconds>
webhook-signature: v1,<base64>      ← only when the webhook is signed
X-Webhook-Event: <event>
<custom headers from webhook.headers, minus reserved ones — see below>

Body: JSON-serialised WebhookPayload
```

- Timeout: **30 seconds**
- Retries: **none by itself** ([planned](roadmap/webhook-retries.md)); a space admin can [send an event again](#send-again)
- Redirects: **not followed.** A 3xx is logged as an `http` failure with its status code.
- Response body: at most 4 KB is read, which is all that gets logged.
- All enabled webhooks for an event fire concurrently via `Promise.allSettled()` (one failure does not block others). Each webhook signs its own copy of the payload, so no webhook ever sees another's signature.

### Send Again

A webhook's page, an opened log: **Send Again** sends that log's event once more, for example to see whether a receiver is
fixed (`WebhookLogService.resend` → `WebhookDispatcher.resend`). It works for successful deliveries too.

- **The same event:** its `event` and `data`, the same `webhook-id`, and as `timestamp` the time it was first sent (from its oldest log kept, so a
  few milliseconds may differ). A receiver that ignores ids it has handled ignores a repeat of a delivery that succeeded.
- **The webhook as it is now:** its current URL, headers and secret, with a new `webhook-timestamp` and signature. Also when it is disabled or no
  longer listens to the event: someone asked for this one.
- **The document is not read again:** a content that was moved or deleted meanwhile is sent with the slug it had.
- The request waits for the receiver (30 seconds at most) and answers the new log, 201 also when the delivery failed; the page tells
  how it went and shows the log. The log sent again stays as it was; both have the same `deliveryId`.
- 404 when the space, webhook or log is not there, also when the webhook is deleted while its receiver answers (the event was sent then); logs are kept `LOCALESS_WEBHOOK_LOG_DAYS`.

### Destination restrictions (SSRF protection)

Delivery runs from the Localess server, inside your network, and the URL and headers are chosen by a space manager. So `apps/server/src/shared/utils/webhook-request.ts` limits where a webhook can go. Without these limits, a webhook, or a redirect from one, could reach internal services or a cloud metadata server (`169.254.169.254`, which on most clouds issues instance credentials) and the reply would show up in the webhook log.

- **URL** (`checkWebhookUrl`): `https:` only, on the default port, with no credentials in the URL. `localhost`, `*.localhost`, `*.internal`, `metadata`, `metadata.google.internal` and private IP literals are refused. The WHATWG URL parser normalises shorthand forms such as `0x7f.1` and `2130706433` before the check.
- **Resolved address** (`isBlockedAddress`, applied in the socket's DNS `lookup`): the connection is refused if the host resolves to any loopback, private, link-local, CGNAT, multicast, reserved or documentation range, IPv4 or IPv6, including IPv4-mapped IPv6. The check runs on the exact address being connected to, so DNS rebinding can't get around it.
- **Headers** (`sanitizeWebhookHeaders`): custom headers can't set `Host`, `Metadata-Flavor`, `Content-Length`, `Transfer-Encoding`, `Connection`, `Content-Type`, `User-Agent`, or any `X-Webhook-*` or `webhook-*` header: saving one is a 400 (`isReservedWebhookHeader`), and one stored before is dropped at delivery.
- **Local development** (`LOCALESS_WEBHOOK_ALLOW_INTERNAL=true`, default `false`): `http:` and local or private targets are allowed, and the resolved-address check is skipped, so a local receiver can be used. Never enable it in production.

A refused delivery sends nothing. It is logged as a `network` failure with `errorMessage` "Webhook URL is not allowed: …".

---

## Signing (Standard Webhooks)

Signing is optional ("Sign deliveries"). Most destinations don't need it: build and deploy hooks (GCP Cloud Build,
Netlify, Vercel, Cloudflare Pages), automation tools (Zapier, Make, n8n) and chat incoming webhooks authenticate the call
with a secret in their URL. Sign when the receiver is your own code (an API, a serverless function, an on-demand
revalidation route) and should check that a delivery is genuine.

Deliveries follow [Standard Webhooks](https://www.standardwebhooks.com) (`shared/utils/webhook-signature.ts`):

```
secret    = whsec_<base64 of 32 random bytes>       // made by the server, shown once
key       = base64-decode(secret without "whsec_")
signature = base64(HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<raw body>"))
header:   webhook-signature: v1,<signature>
```

The signature covers the delivery id and the time as well as the body, so a receiver can refuse a replayed delivery. It
is only in the header; the body has no signature field.

### Verifying a delivery

Use the `standardwebhooks` library (Node, Python, Go, PHP, Java, Ruby, Rust, C#…) on the **raw request body**, exactly
as received (don't re-serialise parsed JSON). It checks the signature and refuses a timestamp more than 5 minutes off:

```ts
import { Webhook } from 'standardwebhooks';

const webhook = new Webhook(process.env.LOCALESS_WEBHOOK_SECRET); // whsec_…
const payload = webhook.verify(rawBody, request.headers); // throws if it isn't genuine
```

### Regenerating

On the webhook's page, the Signing card: **Sign Deliveries** (an unsigned webhook), **Regenerate Secret** (asks first: the
old secret stops at once, so update the receiver), **Turn Off Signing**. A new secret is shown once in "Copy the signing
secret". Webhooks imported from Firebase keep their key (as `whsec_` of the same bytes), but the signature format is new:
the import warns, regenerate and update the receiver.

---

## Execution Logging

Every delivery — success or failure — inserts a `webhook_logs` row and emits a `webhook_logs` change event, so an open log view refreshes over SSE. `WebhookLog` is a discriminated union on `status`:

```typescript
enum WebhookStatus {
  SUCCESS = 'success',
  FAILURE = 'failure',
}

enum WebhookErrorType {
  TIMEOUT = 'timeout',
  NETWORK = 'network',
  HTTP = 'http',
  SECRET = 'secret',     // its secret or a header value can't be decrypted on this server: nothing was sent
}

interface WebhookLogBase {
  id: string;
  event: WebhookEvent;
  url: string;
  requestSize: number;
  data: ContentWebhookPayloadData | TranslationWebhookPayloadData;
  deliveryId: string;     // the webhook-id; the same in every log of an event sent again
  duration: number;       // milliseconds
  createdAt: string;      // ISO 8601
}

interface WebhookLogSuccess extends WebhookLogBase {
  status: WebhookStatus.SUCCESS;
  statusCode: number;
  statusText: string;
  responseBody?: string;
  responseBodyTruncated?: boolean;
}

interface WebhookLogFailure extends WebhookLogBase {
  status: WebhookStatus.FAILURE;
  errorType: WebhookErrorType;       // timeout | network | http | secret
  statusCode?: number;
  statusText?: string;
  responseBody?: string;
  responseBodyTruncated?: boolean;
  errorMessage?: string;
}

type WebhookLog = WebhookLogSuccess | WebhookLogFailure;
```

Every delivery adds a row; `WebhookLogCleanupService` deletes rows older than `LOCALESS_WEBHOOK_LOG_DAYS` (30 by default) once a day, and a webhook's rows go with it (see [Cleanup](#cleanup)). `GET …/webhooks/:webhookId/logs` returns one page, newest first: every delivery kept can be reached page by page; the frontend `WebhookLogService.findAll()` takes a `PagedList`'s params. `event` is checked against the known events, like `status` and `error_type`, and `data` is the payload's data (`WebhookPayloadData`). Webhook and log ids are UUIDv7s; a `:webhookId` that isn't a UUID answers 404. The [WebhookDetailComponent](#frontend) shows the log history a page at a time, filtered and searched on the server.

---

## Dispatch Call Sites

| File                                                                         | Event                   |
|------------------------------------------------------------------------------|-------------------------|
| `apps/server/src/modules/contents/services/content.service.ts` — `publish()`              | `CONTENT_PUBLISHED`     |
| `apps/server/src/modules/contents/services/content.service.ts` — `unpublish()`            | `CONTENT_UNPUBLISHED`   |
| `apps/server/src/modules/contents/services/content.service.ts` — `update()`, `updateData()`, `remove()` | `CONTENT_CHANGED` |
| `apps/server/src/modules/translations/services/translation.service.ts` — `publish()` | `TRANSLATION_PUBLISHED` |
| `apps/server/src/modules/translations/services/translation.service.ts` — writes, `import()` | `TRANSLATION_CHANGED`   |

`translation.service.ts` — `translate()` (a step of Translate Locale) calls `dispatchLater(spaceId, event)`, which sends one event once none came for ten seconds (each instance on its own; a stopping server sends it at once). All others call `WebhookDispatcher.dispatch(spaceId, event, data)`, both from `apps/server/src/shared/services/webhook-dispatcher.service.ts`.

> Translation actions on the Management API (`POST /api/management/v1/.../translations/:locale/create`, `…/:locale/update`, `…/translations/delete`) dispatch `translation.changed` too, when something was written (`TranslationDeliveryService.create()` / `update()` / `remove()`).

---

## Cleanup

`webhook_logs.webhook_id` references `webhooks` with `on delete cascade`, so deleting a webhook (or its space) removes its logs in the same statement.

---

## Frontend

**Routes:** the **Webhooks** tab of [Space Settings](features/spaces/settings.md) (until 5.1.0 under `/developers/webhooks`: those addresses redirect)

```
/features/spaces/:spaceId/settings/webhooks             [SPACE_ADMINS]  ← WebhooksComponent (list)
/features/spaces/:spaceId/settings/webhooks/:webhookId  [SPACE_ADMINS]  ← WebhookDetailComponent
```

**Form validation** (`WebhookDialogComponent`):
- `name`: required, 2–50 chars, no spaces around it (`CommonValidator.SHORT_NAME`, the server's `zShortName`)
- `url`: required, max 2048 chars, `https://` (or `http://localhost` / `http://127.0.0.1` for local development) — error key `webhookUrl`. That client check is feedback only: on create and update the server applies the delivery rule (`checkWebhookUrl` with `LOCALESS_WEBHOOK_ALLOW_INTERNAL`, in `WebhookService`) and answers 400 "Webhook URL is not allowed: <reason>", which the toast shows. So local http is saved only where it can be delivered. Delivery checks the resolved address again, see [Destination restrictions](#destination-restrictions-ssrf-protection).
- When the URL has masked query values (editing), a hint says a `••••` keeps the stored value and a typed one replaces it
- `events`: required, at least one selected
- Headers (optional, "Add Header"): a name and a value per row. Editing, a header shows its name (fixed) and an empty value: left empty it is kept, typed it is replaced; removing the row removes the header
- "Sign deliveries" (adding only): the server makes a secret, shown once after saving; signing an existing webhook is on its page (Signing card)

Webhooks created in the app start enabled (`WebhookRepository.create` sets `enabled: true`); the column itself defaults to `false`, so a row written any other way (the Firebase import, a direct insert) sends nothing until it is enabled. `WebhooksComponent` (list view) shows one page from the server (`PagedList`, `ll-paginator`): the sort headers, the search box and the Status / Events filters change the query. Its columns: Name (and URL), Status, Signing ("Signed" / "Not signed", from `hasSecret`), Events, Updated At. It supports enable/disable toggle, edit, delete, and navigating into a webhook's detail page.

`WebhookDetailComponent` shows a webhook's log history one page at a time from the server (`PagedList`, `ll-paginator`; a new delivery reloads the page shown): search by log id, filter by event/status, Send Again in an opened log, plus enable/disable, edit, and delete actions.

---

## Implementation Files

| File                                             | Purpose                                                                   |
|--------------------------------------------------|---------------------------------------------------------------------------|
| `apps/server/src/infra/database/schema.ts`                  | `webhooks` and `webhook_logs` tables                                      |
| `packages/shared/src/models/webhook.model.ts`         | Types — `WebhookEvent` and friends (server and web)                       |
| `apps/server/src/modules/webhooks/controllers/webhook.controller.ts` | App API — CRUD, status toggle, signing secret (logs: `webhook-log.controller.ts`; URL validation: `services/webhook.service.ts`) |
| `apps/server/src/shared/services/webhook-dispatcher.service.ts` | HTTP dispatch, HMAC signing, execution logging                         |
| `apps/server/src/shared/utils/webhook-request.ts`       | Destination checks (URL, resolved address, headers), guarded POST         |
| `apps/web/src/app/features/spaces/settings/webhooks/webhook.service.ts`     | Frontend HttpClient CRUD + log queries (live queries over SSE)            |
| `apps/web/src/app/features/spaces/settings/webhooks/webhook.validator.ts` | Form validators                                                           |
| `apps/web/src/app/features/spaces/settings/webhooks/`   | UI — list (`webhooks.component`), create/edit (`webhook-dialog/`), detail + log history (`webhook-detail/`) |
