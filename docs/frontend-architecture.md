# Frontend Architecture

> Related: [State Management](frontend-state.md) · [User Roles](frontend-permissions.md) · [Concepts](concepts.md) · [Spartan UI Migration](spartan-ui-migration.md)

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Angular 22 (standalone, zoneless, signals), TypeScript 6.0 |
| State | NgRx Signals (`@ngrx/signals`) |
| UI Components | Spartan/Helm (`packages/ui/`); Angular Material only as residue in `app.config.ts` and `styles.scss` (see below) |
| Styling | Tailwind CSS 4 + SCSS |
| Backend access | `HttpClient` against the NestJS server (`/api/auth`, `/api/app`, `/api/config`); live updates over SSE (`/api/app/events`, `/api/app/spaces/:spaceId/events`) |
| Rich Text | TipTap editor |
| Change Detection | `ChangeDetectionStrategy.OnPush` everywhere + `provideZonelessChangeDetection()` |

---

## Application Entry Points

```
apps/web/src/
  app/
    app.config.ts          ← root providers (HttpClient + apiInterceptor, runtime config, router, paginator defaults, image loader)
    app-routing.ts         ← root routes + authGuard
    app.component.*        ← root shell
    core/                  ← app-wide: api/ (runtime config, SSE, liveQuery, apiInterceptor), services/, stores/, guards/, error handlers, HTTP interceptors, title strategy, utils
    features/              ← all authenticated feature routes (lazy-loaded)
    auth/                  ← AuthModule: login/ (email + password), reset/ (request link), reset-confirm/ (set new password), password-change/ (first sign-in with a password someone else chose)
    shared/                ← reusable UI: components, pipes, directives, cross-feature validators, UI model helpers
  environments/            ← build-time constants only (appName, production, debug, version)
  assets/                  ← static files (icons)
packages/ui/               ← 44+ reusable Spartan/Helm components (imported as @spartan-ng/helm/*)
```

---

## Routing Structure

All authenticated routes live under `/features` and are protected by `authGuard()`:

```
/auth/login                         → LoginComponent (lazy, AuthModule)
/auth/reset                         → ResetComponent (lazy, AuthModule)
/auth/reset/confirm?token=          → ResetConfirmComponent (from the reset email or an admin-issued link)
/auth/password                      → PasswordChangeComponent (passwordChangeGuard: signed in, `passwordChangeRequired`)
/features/                          → redirects to welcome
  welcome                           → WelcomeComponent
  me/                               → profile, account settings
  spaces/:spaceId/
    dashboard                       → DashboardModule
    translations                    → TranslationsModule  [ANY_ROLE]
    contents                        → ContentsModule      [ANY_ROLE]
    assets                          → AssetsModule        [ANY_ROLE]
    schemas                         → SchemasModule       [ANY_ROLE]
    tasks                           → TasksModule         [TRANSLATORS]
    developers/                     → DevelopersModule    [DEVELOPERS]
      webhooks, webhooks/:webhookId → WebhooksComponent / WebhookDetailComponent
      open-api                      → OpenApiComponent (nested under developers, not a standalone route)
    settings                        → SettingsModule      [DEVELOPERS]
  admin/
    users                           → UsersModule         [ADMINS]
    spaces                          → SpacesModule        [ADMINS]
    settings                        → SettingsModule      [ADMINS]
```

Guards in brackets are `roleGuard(list)` (`core/guards/role.guard.ts`), reading the role from `UserStore`; the server enforces the same lists on every `/api/app` call (`@RequireRole`; see [User Roles](frontend-permissions.md)).

`features/whats-new/` holds the What's New dialog (`WhatsNewDialogComponent` + `whats-new.data.ts`). It is opened from the sidebar in `features.component`, which shows an "unseen" marker while the newest entry's version is newer than `LocalSettingsStore.lastSeenWhatsNewVersion`.

---

## Server Integration

The SPA is served by the NestJS server on the same origin as the API, so every call is a relative `/api/...` URL and the session cookie travels automatically. In development `pnpm dev` (or `pnpm start` alone) proxies `/api` to the server (`proxy.conf.cjs`).

- **`apiInterceptor`** (`core/api/api.interceptor.ts`) — adds `X-Requested-With: XMLHttpRequest` to every `/api/` request (the server's CSRF rule for cookie-authenticated writes), and treats a `401` from `/api/app/**` or `/api/auth/me` as signed out: `UserStore.signedOut()` and a redirect to `/auth/login` (not from a page already under `/auth/`: a reset link would lose its token). It also counts writes through `SaveActivityService`, so the sidebar logo shows a save running.
- **`AppConfigService`** (`core/api/app-config.service.ts`) — loads `GET /api/config` in `provideAppInitializer` before the first render: login message, whether password reset by email is available, Unsplash plugin, machine translation enabled. This replaced the build-time `LOCALESS_*` defines, `firebase-config*.json` and Remote Config, so one build serves every install. Falls back to defaults (everything off) if the call fails.
- **`ChangeEventsService`** (`core/api/change-events.service.ts`) — one shared `EventSource` per stream, closed with its last subscriber: `GET /api/app/events` (spaces, users) or `GET /api/app/spaces/:spaceId/events` (everything in the space, the space itself included). `TaskNotifierService` listens to the selected space and to every space where a task the user started still runs. Events are `{ spaceId, entity, id?, op }`; after a reconnect it emits a resync event (`entity: '*'`) because events sent while disconnected are lost. While the tab is away (`TabPresenceService`) no stream is open. The server sends each user only events for data they may read (`apps/server/src/modules/events/utils/event-access.ts`), and ends a stream when its session's access changes (signed out, disabled, deleted, role changed: checked on every 25 s heartbeat and at once on an event about the user's own account); the `EventSource` reconnects with the new role and resyncs, or gets 401 and stops.
- **`TabPresenceService`** (`core/api/tab-presence.service.ts`) — `away$`: true once the tab was hidden for 5 minutes (Page Visibility API) or shown for 30 without mouse, touch or keyboard, false as soon as it is shown or used. The change streams stop meanwhile, so a forgotten tab doesn't keep an on-request container running ([Running in the Cloud](deployment/cloud.md#always-running-or-on-request)). A task the user started (`setBusy`, from `TaskNotifierService`) or any task's progress (`serverActive`) keeps the tab from going away. **Rule:** anything new that calls the server on a timer must stop while the tab is away.
- **`AppUpdateService`** (`core/services/app-update.service.ts`) — asks the user to reload after an upgrade, and never reloads by itself (unsaved work). Every answer of the server names its build, `X-Localess-Build-Time`; `apiInterceptor` hands the headers over, and the user is asked when that build is newer than the one compiled into this tab (`environments/build-info.ts`). An older one is ignored, so nobody is asked after a rollback. No polling: an upgrade restarts the server, the change streams reconnect and refetch, and the answers tell. "Later" holds until the next update. Both sides get the time from one file, `apps/server/build-info.json`, written by `pnpm version:generate` before the build (the Dockerfile does it; CI gives all platforms of an image the same time). `ng serve` has no build and is left alone. `AppErrorHandler` asks too when a lazy-loaded file of the old UI is gone.
- **Error toasts** — `apiErrorMessage(error, fallback)` (`core/utils/api-error.ts`) turns a failed request into the action's message plus the server's reason (`{ message }`), e.g. "Document can not be moved: 'blog/home' is already used"; without a reason the plain fallback stays. `uploadErrorMessage` (413 → "the file is too large") and `translateErrorMessage` (412 → translation not configured) build on it.
- **`liveQuery(scope, fetch)`** (`core/api/live-query.ts`) — the replacement for Firestore's `collectionData`/`docData`: fetches once, then refetches (debounced 100 ms) whenever a matching change event arrives. A fetch failing with a network error, 502, 503 or 504 (a deploy or restart) is retried with backoff (1 s doubling to 30 s) until the server answers, so open pages catch up instead of going stale; other errors (403, 404, 500 …) reach the subscriber, and a newer change event cancels a pending retry. Services return these long-lived Observables, so components did not change.
- **Auth** — email/password via `POST /api/auth/login`; sign-out is `POST /api/auth/logout`. `UserStore` reads the session from `GET /api/auth/me`. A user whose password someone
  else chose (`User.passwordChangeRequired`: generated on first boot, `LOCALESS_ADMIN_PASSWORD`, Add User) is sent to
  `/auth/password` by the login page and by `authGuard()`; the server refuses every other App API call (403
  `PASSWORD_CHANGE_REQUIRED`) until the password is changed.
- **Uploads** — multipart `HttpClient` requests with progress (`reportProgress`); the server streams them to storage and returns the finished asset.

Angular Material residue: `app.config.ts` still registers `provideNativeDateAdapter()` and `MAT_PAGINATOR_DEFAULT_OPTIONS` (the latter has no remaining consumer — `ll-paginator` reads `PAGINATOR_DEFAULT_OPTIONS`), and `styles.scss` still includes the Material theme (`mat.theme`) and the `styles/_mat-*.scss` partials. No `MatDialog` usage remains; dialogs use `HlmDialogService`.

---

## Image Loader

A custom `IMAGE_LOADER` is registered in `app.config.ts` that automatically appends `?w=<width>` for responsive asset resizing via the CDN:

```typescript
// Usage in templates (NgOptimizedImage)
<img ngSrc="/api/cdn/v1/spaces/.../assets/..." width="400" height="300" />
// → becomes: /api/cdn/v1/.../assets/...?w=400

// With thumbnail (for animated images/videos)
<img ngSrc="..." [loaderParams]="{ thumbnail: true }" />
// → becomes: /api/cdn/v1/.../assets/...?w=400&thumbnail=true
```

Lists, grids and Asset fields don't use it: they show the platform thumbnail, one fixed file per asset (a plain `src`,
no `srcset`), so every screen shares the copy in the browser cache:

```html
<img src="/api/app/spaces/{{ spaceId }}/assets/{{ asset.id }}/thumbnail" width="200" height="200" loading="lazy" alt="thumbnail" />
```

WebP, the longest side at most 512 px, for images and videos (`filePreview()`); `404` for any other file. The preview
dialog uses the App API too (`…/preview`, `…/original`, `…/download`), so no screen of the platform reads assets through
the CDN API or the loader any more; it stays for an `ngSrc` on `/api/` that wants `?w=`.

---

## `packages/ui/` Component Library

44+ headless components built on Radix-style primitives (Spartan/Helm pattern). Components include: `accordion`, `avatar`, `badge`, `breadcrumb`, `button`, `card`, `checkbox`, `combobox`, `command`, `dialog`, `dropdown-menu`, `field`, `input`, `popover`, `progress`, `radio-group`, `resizable`, `scroll-area`, `select`, `sheet`, `sidebar`, `skeleton`, `sonner`, `spinner`, `switch`, `tabs`, `textarea`, `toggle`, `tooltip`, `typography` and more.

Import from `@spartan-ng/helm/<component-name>` (path aliases in `tsconfig.json` map these to `packages/ui/<component-name>/src/index.ts`).

**Do not edit `packages/ui/`**: it is kept as Spartan ships it, so a sync with the Spartan CLI does not lose changes.
Add what a component lacks from the app instead: attributes on the Helm element in the template (`role="list"` on
`hlmItemGroup`), or a directive in `shared/directives/` (`llChipRemoveLabel` names a combobox chip's remove button,
`llSplitterValue` gives a resize handle its `aria-valuenow`).

---

## `core/` Module

App-wide singletons and state (`@core/*`). Rule: if more than one feature (or a store) uses it, it lives here;
if one feature uses it, it lives in that feature.

- **`services/`** — App API services (`HttpClient`, reads are `liveQuery`s) used by several features or by a store. One
  service per server controller, named after it: `SpaceController` → `SpaceService`, `SpaceEnvironmentController` →
  `SpaceEnvironmentService`, `SpaceLocaleController` → `SpaceLocaleService` (used by one feature, so it lives in
  `features/spaces/settings/locales/`), `LocaleController` → `LocaleService`, `TaskLogController` → `TaskLogService`,
  `WebhookLogController` → `WebhookLogService` (one feature too: `features/spaces/developers/webhooks/`). A route moves with its controller (`PUT …/default-locale` is the
  space's: `SpaceService.setDefaultLocale`).
  **Rule:** the method that calls an endpoint carries the controller's method name, exactly (`AssetController.findAll`
  → `AssetService.findAll`, `findFolders`, `findUsage`, `upload`, `update`, `remove`, …), so a call is found by name on
  both sides; see the server's names in [server/naming.md](server/naming.md). A convenience method may sit on top
  (`search`, `move`, `createDocument` / `createFolder` over `create`, `createFile` / `importFile` over `upload`,
  `TaskService.create<Kind>` (`createSchemaExport`, `createTranslationImport`, …) over `create` / `createImport`,
  `FirebaseImportService.poll` over `findOne`, `translate` / `translateBatch` over
  `translateText`, `isKeyTaken`, `firstValue`), but calls the controller-named method or the same endpoint, never under
  another name in its place. URL builders that make no request are named for the URL (`TaskService.downloadUrl`).
- **`stores/`** — the 3 NgRx Signal stores (see [frontend-state.md](frontend-state.md))
- **`guards/`** — `roleGuard`, `spaceSelectionGuard`, `guestGuard`, the dirty-form (unsaved changes) guard: `isFormDirtyGuard` on the route, and `confirmLeavingPage(this)` in the component for a reload or a closed tab
- **`utils/content-data.ts`** — `normalizeContent`, `copyBlock`: the shape documents are loaded, compared and saved in
- **`AppErrorHandler`** (`error-handler/app-error-handler.service.ts`) — global Angular error handler for errors nobody handled (`provideBrowserGlobalErrorListeners()` in `app.config.ts` routes uncaught errors to it, including an HTTP call subscribed without an `error` callback). Shows a generic error toast via `NotificationService`, then delegates to the default handler (console). Chunk-load failures (a stale tab after a deploy) instead have `AppUpdateService` ask for a reload. A handled HTTP error is not reported here: the caller shows its own message, so the user sees one toast.
- **`FormErrorHandlerService`** (`error-handler/form-error-handler.service.ts`) — maps reactive-form control errors to display messages
- **HTTP Interceptor** — `apiInterceptor` (`api/`, see above). There is no error interceptor: it reported every HTTP error to `AppErrorHandler`, which added a generic toast next to the caller's own message
- **`api/`** — `AppConfigService`, `ChangeEventsService`, `liveQuery`, `apiInterceptor` (see [Server Integration](#server-integration))
- **`PageTitleStrategy`** (`title/page-title.strategy.ts`) — a `TitleStrategy` that sets `<title>` to `<appName> - <route title>`
- **`utils/`** — stateless helpers: `filter-predicate-utils`, `name-utils`, `object-utils`

---

## `shared/` Structure

```
shared/           ← reusable UI only (`@shared/*`)
  models/        ← UI-only model helpers (labels, icons, sorting, form shapes). The API's JSON shapes themselves
                   (timestamps are ISO strings), enums and role lists come from `@localess/shared` (packages/shared)
  components/    ← tree, table, paginator, filter-toolbar, upload-queue (see components/README.md), active-tasks, instance-label, locale-icon, asset-card, background, logo,
                   confirmation-dialog, image-preview-dialog, translate-locale-dialog, unsplash-assets-select-dialog, dialog (width constants)
  directives/    ← custom Angular directives
  pipes/         ← custom Angular pipes (incl. `hasRole`, see frontend-permissions.md)
  validators/    ← reactive form validators used by more than one feature (`common`, `label`, `space`); single-feature validators
                   live in their feature (e.g. `features/spaces/schemas/shared/schema.validator.ts`)
  generated/     ← auto-generated code (do not edit manually)
```

---

## Security Headers

The server sets browser security headers on every non-API response (`apps/server/src/infra/static/static-site.ts`, an `onSend` hook skipped for `/api/**`). That's on purpose: `/api/cdn/v1` assets must stay embeddable on customer sites, and they send their own sandbox CSP (`apps/server/src/modules/assets/utils/asset-headers.ts`). The same file gives hashed bundles `public,max-age=31536000,immutable` and `index.html` / `ngsw*` `no-cache`; `SpaFallbackFilter` serves `index.html` for unknown non-API GETs.

| Header | Value |
|---|---|
| `Content-Security-Policy` | The app's CSP, enforced: the browser blocks what it doesn't allow. |
| `X-Frame-Options` | `SAMEORIGIN` (the same as `frame-ancestors 'self'`, for older browsers). |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

Every response, API included, gets two more from `apps/server/src/infra/http/response-headers.ts`:

| Header | When |
|---|---|
| `Strict-Transport-Security: max-age=31536000` | Over HTTPS only (`request.protocol`, which follows `X-Forwarded-Proto` from the proxies `LOCALESS_TRUST_PROXY` lists). One year, this host only: no `includeSubDomains`, no `preload`. A plain-HTTP install sends none. |
| `Cache-Control: no-store` | `/api/app/**`, `/api/auth/**` and `/api/config`, unless the route set its own (asset files and thumbnails are `private, immutable`); and every `/api/management/**` response. |

How the CSP is built:

- **Scripts** allow `'self'` and the inline scripts of the built `index.html` by hash, with no `'unsafe-inline'` and no `'unsafe-hashes'` (no inline event handlers are allowed). The server reads `index.html` at startup and hashes each inline `<script>` (`inlineScriptHashes()`); today that is the one Angular's critical-CSS inlining adds to switch the stylesheet from `media="print"` to `all`. A new Angular release that changes it needs no change here. The theme bootstrap is a file (`apps/web/src/scripts/theme-init.js`), not inline. There is no identity-provider sign-in, so no third-party scripts are needed.
- **Inline event handlers** (`onload="…"`) are blocked. Angular used one for the stylesheet switch before it moved to an inline script; if a build brings one back, the stylesheet stays `media="print"` and the app is unstyled. The e2e error guard fails any test that logs a CSP violation, so a full e2e run on a production build catches it.
- **Styles** need `'unsafe-inline'`: Angular component styles, Spartan and the inlined critical CSS all depend on it. Google Fonts are allowed for styles and fonts.
- **Connections** allow `'self'` and any `https:` site: an upload from a link and an Unsplash import are downloaded by the browser before they are uploaded, and the release check calls `api.github.com`. A link to a plain `http:` file can't be uploaded that way.
- **Frames** allow `https:` plus `http://localhost` / `http://127.0.0.1` on any port, because visual-editor preview environments can be any site. A preview on another plain-`http:` address (a LAN address such as `http://192.168.1.20:3000`, `http://host.docker.internal:3000`) is blocked: the Visual Editor shows a blank frame. Serve it over HTTPS, or open it through `localhost`.
- **Images and media** allow `'self'`, `data:`, `blob:` and any `https:` site: an image from a plain `http:` URL doesn't show.
- **Adding a new external origin** (a script CDN, an API the browser calls directly, a font host) means adding it to the matching directive in `contentSecurityPolicy()` in `static-site.ts`, or the browser blocks it. The e2e suite reports a violation as a test failure (`watchAppErrors` in `apps/e2e/tests/support/fixtures.ts`), but only for the pages it visits.

## Implementation Files

- `apps/web/src/app/app.config.ts` — root provider configuration
- `apps/web/src/app/core/api/` — runtime config, change events (SSE), `liveQuery`, `apiInterceptor`
- `apps/web/src/app/app-routing.ts` — root routes and `authGuard`
- `apps/web/src/app/features/features-routing.module.ts` — all feature routes and role guards
- `apps/server/src/infra/static/static-site.ts` — static serving, cache and security headers
- `packages/ui/` — shared component library
