# User Roles

> Related: [Frontend Architecture](frontend-architecture.md) · [Frontend State](frontend-state.md) · [Auth Tokens](auth-tokens.md)

## Two Access Systems

Localess has **two separate access systems** that should not be confused:

| System | Used by | Stored in | Enforced by |
|--------|---------|-----------|-------------|
| **User roles** | CMS users (editors, admins) | `users.role`, `space_members` | Server guard on `/api/app/**` (`@RequireRole`) + route guards + UI |
| **API token types** | Programmatic API consumers | `tokens` table | `TokenAuthService` on `/api/cdn/v1/**` |

This document covers **user roles**. See [Auth Tokens](auth-tokens.md) for API tokens.

---

## The Roles

A user may have a **global role**, which applies in every space (`users.role`), and **space roles**, each in one space
(`space_members`); there is no permission list. **In a space the higher of the two applies** (`highestRole`): a space role
only adds access. Either may be missing:

| Person | Global role (`users.role`) | Space roles (`space_members`) |
|---|---|---|
| Runs the installation | `admin` | – |
| Marketing editor who may look around | `viewer` | `editor` in Marketing |
| Freelancer | `null` | `editor` in Shop |
| Signed up, no access yet | `null` | – |

Each role does everything the next one in the table does, and more:

| Role | Who it is for | Can do |
|---|---|---|
| `admin` | runs the installation | Invites and manages users, creates and deletes spaces (Admin → Spaces, the Firebase import), connects integrations, and does everything a space admin does. Never a role in one space |
| `space_admin` | runs a space | Everything a developer does, plus Space Settings (general, locales, environments, API tokens), members, webhooks, regenerating asset metadata, and deleting all translations |
| `developer` | builds the site that reads Localess | Everything an editor does, plus schemas (the section: view, edit, import, export), and import and export of translations |
| `editor` | writes and publishes content | Contents, assets and translations (create, edit, delete, publish), translation keys (add, rename, labels), Translate Locale, machine translation, Unsplash, and the preview links (Links, Draft and Published JSON) |
| `viewer` | reviews, follows along | Reads the Dashboard, contents, assets and translations; changes nothing |

**No role in a space: the space answers 404**, as one that does not exist, so nobody learns of spaces they can't open. A
role that is too low answers 403. Both roles are read from the database on **every request**, so a change applies at once
on the server.

Global roles and space roles are given in [Admin → Users](features/admin/admin-users.md), space roles also in
[Space Settings → Members](features/spaces/settings.md#memberscomponent). A space role no higher than the global one has no
effect: it is kept, shown as such, and applies again when the global role is lowered. The design, and what is still to come:
[Space permissions](roadmap/space-permissions.md).

Blocking sign-in is the separate `users.disabled` flag: a disabled user can't log in, and their sessions stop resolving.

### The role lists

A route or a screen names the roles it lets in by one of the lists of `packages/shared/src/roles.ts`, the same on the
server and in the web. The lists nest (each one is the next with one role more); `admin` is in every list and never let
in implicitly:

| List | Roles | Guards |
|---|---|---|
| `ANY_ROLE` | all five | a space and what is in it: reading contents, assets, translations and the schemas they are made of (the Schemas section is for `DEVELOPERS`); the Dashboard |
| `CONTENT_WRITERS` | Admin, Space Admin, Developer, Editor | contents, assets, translations (values, keys, labels, delete), publishing, Translate Locale, machine translation, Unsplash, the preview links (`POST …/temporary-tokens`), a task's page (each role sees the kinds it may start) |
| `DEVELOPERS` | Admin, Space Admin, Developer | schemas (the section, write, import/export), translations import/export |
| `SPACE_ADMINS` | Admin, Space Admin | Space Settings, tokens, members, webhooks, regenerating asset metadata, delete all translations |
| `ADMINS` | Admin | users, Admin → Spaces (list, create, delete), integrations, the Firebase import |

---

## How Guards Work

### Server (the real enforcement)

Every `/api/app/**` and `/api/auth/**` route goes through the global `AuthGuard` (`apps/server/src/auth/auth.guard.ts`):
it requires a valid session unless the route is `@Public()`, then checks the route's `@RequireRole` against the user's
current role: on a route with `:spaceId` the one in that space (`SpaceAccessService.findRole`), elsewhere `users.role`:

| Decorator | Passes when |
|---|---|
| `@Public()` | always (login, password reset, `/api/config`, the public `/api/cdn/v1` API, health) |
| `@RequireRole('admin')` | the role is the one named |
| `@RequireRole(CONTENT_WRITERS)` | the role is in the list (one of `roles.ts`, or an inline `['admin', 'editor']`) |
| `@SignedIn()` | any signed-in session, even without a role (`GET /api/auth/me`, the profile writes under `/api/app/me`, `GET /api/app/spaces/names` with the caller's own spaces, the locale catalog, the global change stream) |
| *(none)* | **refused** (403, logged): every session route declares `@RequireRole` or `@SignedIn`, so a forgotten role never opens a route to every signed-in user. `architecture.test.ts` fails on such a route before it runs |

A space role can't be checked where no space is named: a route without `:spaceId` declares `ADMINS` or `@SignedIn()`, one
with it never `@SignedIn()` (`architecture.test.ts`). A handler gets the role it was checked with as `@CurrentRole()`; feature
code never reads `user.role`.

On a method `@RequireRole` replaces the controller's. No session → `401`; no role in the space → `404`; a role outside the
list → `403`. Checks that
depend on the body live in the service: creating or deleting a task needs the roles its `kind` names
(`modules/tasks/utils/task-roles.ts`: schema tasks, translation import and export `DEVELOPERS`, metadata regeneration
`SPACE_ADMINS`, Translate Locale `CONTENT_WRITERS`). The same map decides what a user reads: the task list
answers only the kinds the user may start, and another kind's task, logs or file answer 404. The change streams (`/api/app/events`, `/api/app/spaces/:spaceId/events`) send each entity's events to the roles that may read it, except a task's own events (its row, its progress), which reach every role like `GET …/tasks/active`: every screen tells everyone what a task is about to change
(`modules/events/utils/event-access.ts`), with the roles the stream was opened with (the global stream sends a `spaces` event by the role in that space); a stream ends when that access changes
(signed out, disabled, deleted, another global role or space role), so the browser reconnects with the new role or stops on 401
(`EventStreamService`). CSRF: every non-GET request authenticated by the session cookie must carry
`X-Requested-With` (added by the Angular `apiInterceptor`).

### Frontend (navigation only)

`authGuard()` in `apps/web/src/app/app-routing.ts` sends signed-out users to `/auth/login`; `guestGuard`
(`core/guards/guest.guard.ts`) sends signed-in users away from it. Feature routes in `features-routing.module.ts` use
`roleGuard(list)` (`apps/web/src/app/core/guards/role.guard.ts`):

```typescript
{ path: 'settings', canActivate: [roleGuard(SPACE_ADMINS)] }
```

The role is the one in the URL's space (`SpaceStore.role`: `spaceSelectionGuard` on `spaces/:spaceId` selected it before),
outside a space the one of the remembered space, or the global role when there is none; `admin` is never a space role, so
the admin pages are safe with either. The guard waits until `UserStore.loaded()` (the `GET /api/auth/me` check has answered), so a deep link opened in a new
tab is decided on the real role; a role outside the list is redirected to `/features`. Every section has its guard:
Dashboard, Translations, Contents, Assets (`ANY_ROLE`), Schemas (`DEVELOPERS`), Tasks (`CONTENT_WRITERS`; no sidebar item: a task is
opened from its **View task** link or the toast at its end, see [Tasks](features/spaces/tasks.md)), Settings with its Webhooks
(`SPACE_ADMINS`), Admin → Users, Admin → Spaces and Admin → Settings (`ADMINS`). The addresses Webhooks had before
(`/developers/webhooks`) redirect to `/settings/webhooks`.

A guard runs when a page is opened. When the role is lowered **on the open page** (by someone else, or by a Space Admin for
themself), `FeaturesComponent` asks the page's guards again (`isPageAllowed`: `roleGuard` carries its list, so there is no second
one to keep in step). A page the new role may not open is left for the space's dashboard, or outside a space for the start
page, with the toast *Your role has changed*; open dialogs close with it. Unsaved changes are asked about first, as on any
navigation. Until then a live list that is refused (403) keeps what it shows and reports no error (`liveQuery`).

---

## How UI Conditionally Renders

### `hasRole` pipe (templates)

`HasRolePipe` (`apps/web/src/app/shared/pipes/has-role.pipe.ts`) checks `SpaceStore.role`, the role in the open space. It takes a list's name and returns an
`Observable<boolean>`, so pair it with `async`:

```html
@if ('CONTENT_WRITERS' | hasRole | async) { <button>Publish</button> }
@if (item.role | hasRole | async) { ... }   <!-- a RoleListName, or undefined: shown to everyone signed in -->
```

A control that calls an endpoint is shown to the roles that endpoint lets in. The **Draft / Published *locale* JSON**
items (Translations and the document editor, More menu) and Contents → More → **Links** open the CDN API with a
[temporary token](auth-tokens.md#temporary-tokens) (`POST …/temporary-tokens`, `CONTENT_WRITERS`), so they are
`'CONTENT_WRITERS' | hasRole`; a More button whose menu would be empty for the role is not shown (Contents and Translations for
a viewer).

**What a viewer opens is read-only**, not a form whose Save is missing:

- *A document*: every field is disabled, no block can be added, copied, moved or removed, and Ctrl/Cmd + S does nothing, so
  nothing can end up unsaved (`EditDocumentComponent.readOnly` → `EditDocumentSchemaComponent.readOnly`). Blocks open, the locale
  can be changed, and the Visual Editor works without the toolbar on the selected block.
- *Translations*: one locale to read; no target locale, value field or Translate.
- *Assets*: a dropped or pasted file is not taken; a row without an action has no menu.

### Component code

`hasRole(user, roles)` from `@localess/shared` (one role or a list), with the role from `SpaceStore` (the one in the open space), not from `UserStore` (the global
one):

```typescript
hasRole({ role: this.spaceStore.role() }, DEVELOPERS);
this.userStore.isRoleAdmin();   // boolean signal
```

---

## Access Lifecycle

1. An admin invites a user → `POST /api/app/users` creates the `users` row with its `role` (or none) and its
   `spaceMembers` (`{ spaceId, role }[]`, optional)
2. The user signs in with their password → a session row is created; the cookie holds only a random
   value whose hash is stored
3. An admin changes the role → `PATCH /api/app/users/:id { role, spaceMembers? }` (a list given replaces the user's; left
   out, it stays), or a space admin the one in their space → `…/spaces/:spaceId/members`
4. **The server applies it on the user's next request** — every request re-reads the row through the session
5. The change ends the user's change streams; the browser opens them again and reads the session (`GET /api/auth/me`) and
   the spaces with their roles (`GET /api/app/spaces/names`) once more, so the sidebar and buttons follow within seconds.
   A page already open stays, even one the new role could not open (the server refuses its requests), unless its space is
   gone from the list: then the app leaves it

## Who Can Manage Users

Admins only (`@RequireRole(ADMINS)` on `UserController`, `roleGuard(ADMINS)` on the route). An admin may give any role
to anyone. Two rules remain: at least one active admin always remains (a change that would remove the last one is a
409, checked under row locks in `UserRepository`; space roles never count for it), and nobody disables themselves.

**Members of a space** (`/api/app/spaces/:spaceId/members`, `SPACE_ADMINS`): a space admin gives an existing user, named by
their exact email, any role in that space, changes it and takes it away. They can't create accounts, list the
installation's users or change a global role. The list shows everyone who may open the space, so a space admin sees the
admins and everyone else with a global role too.

## Implementation Files

- `packages/shared/src/models/user.model.ts` — `User`, `UserRole`, `USER_ROLES`, `SpaceRole`, `SPACE_ROLES`
- `packages/shared/src/roles.ts` — the role lists, `ROLE_LISTS`, `hasRole`, `highestRole` (server and web)
- `apps/server/src/auth/decorators.ts` / `auth.guard.ts` — `@Public`, `@RequireRole`, `@SignedIn`, global guard (fails closed) + CSRF check
- `apps/server/src/auth/services/space-access.service.ts` — the only code that turns a user into a role in a space
- `apps/server/src/modules/spaces/` (`space-member.*`) — a space's members; `shared/data-rules/space-members.ts`: the events of a changed space role
- `apps/server/src/modules/events/utils/event-access.ts` — who receives which change event
- `apps/server/src/modules/tasks/utils/task-roles.ts` — the roles of each task kind
- `apps/server/src/modules/users/` — user management API (admins only)
- `apps/web/src/app/core/stores/space.store.ts` — the user's spaces with their role in each; `role`, which every check reads
- `apps/web/src/app/core/stores/user.store.ts` — loads `GET /api/auth/me`, exposes `role`, `isRoleAdmin`, `loaded`
- `apps/web/src/app/core/guards/role.guard.ts` — `roleGuard(roles)`
- `apps/web/src/app/shared/pipes/has-role.pipe.ts` — `hasRole` template pipe
- `apps/web/src/app/features/features-routing.module.ts` — all route guards (`roleGuard`)
- `apps/web/src/app/shared/models/user-role.model.ts` — the roles as Admin → Users, Members and Me show them (label, icon, description; keep the descriptions and the table above the same), `hasNoEffect`
- `apps/web/src/app/shared/components/role-select/`, `role-label/` — the list to choose a role from (`ll-role-select`), a role with its icon (`ll-role-label`)
- `apps/web/src/app/features/admin/users/user-access/` — global role and space roles, in both user dialogs
- `apps/web/src/app/features/spaces/settings/members/` — Space Settings → Members
- `apps/server/test/roles.test.ts`, `space-members.test.ts`, `apps/e2e/tests/api/role-matrix.spec.ts` — every role, global and in one space, against the routes; `admin/users.spec.ts`, `space/members.spec.ts`: the screens
