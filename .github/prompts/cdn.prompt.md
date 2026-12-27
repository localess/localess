You are working on the Localess CDN layer.

Read these docs before making changes:
- [CDN & Caching](../../docs/cdn-caching.md) — cv pattern, TTLs, redirect flow
- [Publish Flow](../../docs/publish-flow.md) — when cache is invalidated
- [V1 API](../../docs/v1-api.md) — CDN and Management API endpoints, token auth, asset transforms

Key files:
- `apps/server/src/modules/{contents,translations,assets}/controllers/*.cdn.controller.ts` — the CDN route handlers; shared plumbing in `apps/server/src/infra/http/v1/`
- `apps/server/src/infra/http/v1/cache-control.ts` — cache TTL constants
- `apps/server/src/auth/services/token-auth.service.ts` — token auth (guards in `apps/server/src/auth/guards/`)
- `apps/server/src/modules/assets/services/asset-delivery.service.ts` — asset delivery (transforms in the request, never stored)
