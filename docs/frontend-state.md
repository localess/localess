# Frontend State Management

> Related: [Frontend Architecture](frontend-architecture.md) · [User Roles](frontend-permissions.md)

## Overview

State is managed with **NgRx Signals** (`@ngrx/signals`). Three global signal stores are provided at root level and initialized at app startup. All stores use `patchState` for updates — never mutate signal state directly.

---

## Store Overview

| Store | Key | Persisted | Purpose |
|-------|-----|-----------|---------|
| `UserStore` | `LL-USER-STATE` | `isAuthenticated` only | Session user (`GET /api/auth/me`), role |
| `SpaceStore` | `LL-SPACE-STATE` | `selectedSpaceId`, `selectedEnvironmentBySpaceId` | Active workspace, content path, schemas |
| `LocalSettingsStore` | `LL-SETTINGS-STATE` | All fields | User preferences (theme, layouts, editor) |

---

## UserStore

**File:** `apps/web/src/app/core/stores/user.store.ts`

Reads the session from `GET /api/auth/me` (via `load()`, run in `onInit`). The response carries the user's identity, whether they have a password and `role`, read from the `users` row — there are no token claims.

```typescript
// Key state
{
  id, displayName, initials, email, emailVerified, photoUrl,
  role: UserRole | undefined,   // the global role: admin, space_admin, developer, editor, viewer
  isAuthenticated: boolean,
  loaded: boolean,            // the /api/auth/me check has answered at least once
  unreachable: boolean,       // the check failed without an answer about the session and is being retried
  hasPassword: boolean,       // from the user's hasPassword
  passwordChangeRequired: boolean  // someone else chose the password: only /auth/password is open until it is changed
}

// Props
loaded$           // `loaded` as an observable, created once, for the guards that wait for the session check

// Key computed
isRoleAdmin: computed(() => role() === 'admin')
activeUserId: computed(...)   // the user who may use the app now; undefined while checking, signed out, or before a
                              // password someone else chose is changed. SpaceStore's list and every long-lived
                              // subscription follow it

// Key methods
load()            // GET /api/auth/me → signedIn(user); signedOut() on 401 (no session) or another 4xx;
                  // no answer, 408, 429 or 5xx (a restart) → unreachable: true, retried after 1 s, 2 s, 4 s, then every
                  // 10 s with loaded still false, so the guards wait and a deep link is kept. AppComponent shows
                  // "The server is unavailable. Retrying…" on the loading screen (#ll-boot in index.html) meanwhile.
signedIn(user)    // patches the user state, persists isAuthenticated: true (also called by the login form)
signedOut()       // resets to the initial state with loaded: true, persists isAuthenticated: false
```

Sign-in: **email and password** only (Google and Microsoft were removed in 5.0.0, [Social login](roadmap/social-login.md)).

`role` is the role in **every** space; what a page offers is decided by `SpaceStore.role` (below). `MeService` passes the updated user to `signedIn()` after a profile or email change, and the `apiInterceptor` calls `signedOut()` on a `401` from the app API. The session is read again (`_watchOwnAccount`) on a `users` event about the user and after the global stream reconnects: a changed role ends the stream, so it applies within seconds, without a reload. While the server does not answer such a repeated check, the app goes on with what it knows.

---

## SpaceStore

**File:** `apps/web/src/app/core/stores/space.store.ts`

Holds the sidebar's list of spaces, and the selected space with what its screens need. The list is from `GET /api/app/spaces/names` (`SpaceSummary[]`: `{ id, name, role }`, the spaces the user has a role in, with that role), a `liveQuery` refetched on `spaces` change events and after the stream reconnects (a changed role ends it), read for the signed-in user (`UserStore.activeUserId`) and dropped with them; the server leaves out spaces being imported or whose import failed. Once a space is selected (and listed), the store reads it (`GET /api/app/spaces/:spaceId`: the space with `defaultLocale` and `spaceLocales`) and its environments (`GET /api/app/spaces/:spaceId/environments/names`), both live.

```typescript
// Key state
{
  spaces: SpaceSummary[],    // the sidebar list: every space the user has a role in, by name, with that role
  loadedFor: string | undefined,        // the user `spaces` was read for
  currentSpace: Space | undefined,      // the selected space with its default locale and locales, once it arrived
  environments: IdNameUrl[],            // the selected space's environments, in their order
  selectedSpaceId: string | undefined,
  selectedEnvironmentBySpaceId: Record<string, string>,
  environment: IdNameUrl | undefined,
  contentFolderId: string | null, // content folder shown (null: root); breadcrumbs come from the live folder map
  assetFolderId: string | null,   // asset folder shown (null: root); breadcrumbs come from the live folder map
  schemas: Schema[],         // schemas for the selected space (every one: the editors and the Schemas page read them)
  schemasLoaded: boolean,    // whether schemas arrived for the selected space (false again on a space change)
  contentFolderSummaries: ContentFolderSummary[],     // every content folder, light (GET …/contents/folders)
  contentDocumentSummaries: ContentDocumentSummary[], // every document, light, no data (GET …/contents/documents)
  contentFoldersLoaded: boolean, contentDocumentsLoaded: boolean,
  assetFolders: AssetFolderSummary[], // every asset folder, light (GET …/assets/folders)
  assetFoldersLoaded: boolean,
  assetFiles: AssetFileSummary[],     // every file, light (GET …/assets/files), only once asked (loadAssetFiles())
  assetFilesWanted: boolean,          // an editor showed an Asset field; false again on a space change
  assetFilesLoaded: boolean
}

// Key computed
role:          computed(() => the selected space's role in `spaces` ?? UserStore.role())  // every check reads this one
loaded:        computed(() => loadedFor() === activeUserId())  // the list was read for this user (success, empty, or error)
selectedSpace: computed(() => currentSpace()?.id === selectedSpaceId() ? currentSpace() : undefined)
locales:       computed(() => selectedSpace()?.spaceLocales.map(it => it.locale))  // the one place the web reads spaceLocales
defaultLocale: computed(() => selectedSpace()?.defaultLocale)
// `spaces`: SpaceService.findAllNames(), again on each `spaces` event; the space guard reads the same list
hasNoSpaces:   computed(() => loaded() && spaces().length === 0)  // gated on loaded so it is not true before the first response
contents / contentFolders / contentDocuments / contentById  // the content light lists with their paths (withFullSlugs)
contentsLoaded: computed(() => contentFoldersLoaded() && contentDocumentsLoaded())
assetFileById: computed(() => new Map(assetFiles().map(it => [it.id, it])))  // the Asset and Assets fields read it
```

Key methods:
- `_syncSpaces(userId)` — private `rxMethod` that streams `SpaceService.findAllNames()` for the signed-in user, fed from `onInit` with `activeUserId`. Sets `loadedFor`; keeps the selected space (and its open folders) while it is listed, else selects the first (none when the list is empty)
- `spaceById(id)` — returns a `computed` signal of the space with that id (or `undefined`)
- `changeSpace(space: IdName)` — switch active workspace (a listed one, else the first), reset paths; the environment resolves once the space's environments arrive (the remembered one by id, else the first)
- `changeContentFolder(id)` / `changeAssetFolder(id)` — the folder shown (`null`: the root)
- `changeEnvironment(env)` — switch preview environment (persisted per space)
- Contents (computed from `contentFolderSummaries` and `contentDocumentSummaries`, each with its `fullSlug` worked out from the folder chain, `core/utils/content-summaries.ts`): `contents`, `contentFolders` (breadcrumbs, the Move dialog), `contentDocuments` (the Link field), `contentById` (the References / Reference fields show their documents from it, live). Read again on every `contents` change event; when spaces grow, patch it from the event instead ([roadmap](roadmap/content-store-patch.md))
- `_syncSpaceData(spaceId)` — private `rxMethod`, fed from `onInit` with `selectedSpaceId` (or `undefined` while signed out). Owns the live queries of the selected space (`spaceService.findOne`, `spaceEnvironmentService.findAllNames`) and its `schemas`, contents and asset folders (`GET …/contents/folders`, `…/contents/documents`, `…/assets/folders`; HTTP fetch + refetch on the space's SSE change events): on every id change it clears the space, its environments, `schemas`, contents and asset folders, then `switchMap`s to the new space's queries, closing the old ones (and, with the last subscriber, that space's `EventSource`). Each query retries with exponential backoff (1s → 30s cap) and an error toast. Only for a space in the loaded list, which is one the user has a role in
- `loadAssetFiles()` — the Asset and Assets fields call it: sets `assetFilesWanted`, and `_syncAssetFiles(spaceId)` (private `rxMethod`) then keeps `assetFiles` live (`GET …/assets/files`) until the space changes or the user signs out

**The URL selects the space, not the store.** Every space route lives under a componentless `spaces/:spaceId` parent in `features-routing.module.ts`, guarded by `spaceSelectionGuard` (`apps/web/src/app/core/guards/space-selection.guard.ts`). The guard waits for `loaded$` (a `withProps` observable of `loaded`, created once so guards don't leave an effect behind per navigation), then:
- `:spaceId` is in `spaces` → `changeSpace()` if it differs from the stored selection, allow.
- otherwise (deleted, mistyped, another install) → warning toast, redirect to the stored space's dashboard, or the first space if that one is gone too (never back to an id that would fail again), or `/features/welcome` when there are none.

A `roleGuard` below it therefore decides on the role in the URL's space. When the **open** space leaves the list (deleted, or the user's access taken away), `FeaturesComponent` says so and goes to the space the store fell back to, or to Welcome. A role that is lowered in the open space: [User Roles](frontend-permissions.md#frontend-navigation-only).

This is what makes shared links work: the persisted `selectedSpaceId` is only a default for when the URL names no space. Don't call `changeSpace()` before navigating — navigate and let the guard select, so an unsaved-changes `canDeactivate` can still cancel the switch. Selecting the space is all it takes: the store then moves its own contents/schemas live queries to it (see `_syncSpaceData`).

**Space Environments** — a Space can have multiple environments (e.g. staging, production URLs). The selected environment is persisted per space in `selectedEnvironmentBySpaceId`, **by id** (names may repeat); a stored id that no longer matches (or a name stored by an older version) falls back to the first environment.

---

## The instance label

Not a store: the installation's label (`LOCALESS_INSTANCE_NAME` / `LOCALESS_INSTANCE_COLOR`) comes with the runtime config
(`AppConfigService.config().instance`, from `GET /api/config`), shown by `ll-instance-label` in the sidebar and on the
login page. It is deployment configuration, not data: there is no settings table or settings page.

Runtime server configuration (login message, plugins, machine translation) is not in a store: it is `AppConfigService.config()` (`core/api/`), loaded from `GET /api/config` before the first render — see [Frontend Architecture](frontend-architecture.md#server-integration).

---

## LocalSettingsStore

**File:** `apps/web/src/app/core/stores/local-settings.store.ts`

Fully client-side user preferences, persisted to `localStorage`. No server interaction.

```typescript
{
  theme: 'light' | 'dark' | 'auto',
  debugEnabled: boolean,
  editorEnabled: boolean,
  editorSize: '' | 'sm' | 'md' | 'lg' | 'xl',
  editorFormWidth: number,         // % width of the form panel in the editor
  assetLayout: 'list' | 'grid',
  assetDialogLayout: 'list' | 'grid',
  translationLayout: 'list' | 'tree',
  markdownMode: 'source' | 'wysiwyg',  // how markdown fields are edited
  lastSeenWhatsNewVersion: string   // newest What's New entry the user has opened
}
```

Theme switching applies CSS classes + `data-theme` attribute to `<html>` immediately. `'auto'` is resolved once: `load()` (run in `onInit`) checks the OS `prefers-color-scheme` media query at startup and patches `theme` to `'light'` or `'dark'`. It does not listen for later OS changes.

`markdownMode` is the author's chosen way of editing markdown content fields — raw markdown or the visual editor — remembered across reloads and shared by every markdown field at once. See [Contents → Field Editors](features/spaces/contents.md#the-mode-is-a-remembered-user-preference).

---

## Store Usage Pattern

Inject stores using `inject()` in components or services:

```typescript
// In a component
readonly spaceStore = inject(SpaceStore);
readonly userStore  = inject(UserStore);

// Read state as signals
const spaceId = this.spaceStore.selectedSpace()?.id;
const isAdmin = this.userStore.isRoleAdmin();

// Update state
this.spaceStore.changeEnvironment(env);
this.localSettingsStore.setTheme('dark');
```

Never call `patchState` from outside the store — use the store's exposed methods.

---

## Adding a New Store

1. Create `apps/web/src/app/core/stores/<name>.store.ts`
2. Use `signalStore({ providedIn: 'root' }, withState<T>(...), withMethods(...), withComputed(...), withHooks(...))`
3. Initialize in `withHooks.onInit` if it needs to load data
4. Persist to `localStorage` only what's needed for app shell restore (not server data — that comes from live queries)
