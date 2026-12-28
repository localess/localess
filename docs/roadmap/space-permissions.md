# Space permissions: a role per space (phases 1 to 4 of 5 done)

> Status: phases 1 (server, shared contract), 2 (web, role per space), 3 (screens) and 4 (sections and links) built
> 2026-12-28; phase 5 to do (see [Phases](#phases)). "Today" below is what it was before phase 1. Decided since: the member list shows everyone with
> access, admins and others with a global role included; the two roles are called **global role** and **space role**.
> Related: [User Roles](../frontend-permissions.md) ·
> [Admin → Users](../features/admin/admin-users.md) · [Space Settings](../features/spaces/settings.md) ·
> [Auth Tokens](../auth-tokens.md) · [Server architecture](../server/architecture.md)

Today a user has one role and it applies to every space (`users.role`). Whoever may edit one space may edit, and read,
all of them. This design lets a role apply to **one space**, adds the role **Space Admin**, removes the role
**Translator**, and moves some rights between the roles.

## The model

| Level | Roles | Stored in |
|---|---|---|
| Global role: in every space | none, `viewer`, `editor`, `developer`, `space_admin`, `admin` | `users.role` (exists) |
| Space role: in one space | `viewer`, `editor`, `developer`, `space_admin` | `space_members` (new) |

**A user's role in a space is the higher of the two.** The role lists nest (`packages/shared/src/roles.ts`), each role
doing everything the one before it does, so "higher" is well defined.

| Person | Global role | Space role |
|---|---|---|
| Runs the installation | `admin` | – |
| In-house developer | `developer` | – |
| Marketing editor who may look around | `viewer` | `editor` in Marketing |
| Freelancer | none | `editor` in Shop |
| Client who runs their own team | none | `space_admin` in their own space |
| Client who only follows along | none | `viewer` in their own space |

**Why two levels, and not space roles alone:** most installations have one team that works in every space. With space roles
alone, each new space would need everyone added again, and an admin would have to be a member of a space to open it.

Rules:

- **A space role only adds access.** "Editor everywhere but in Finance" can't be said: set the global role to
  None and name the spaces. A rule that takes access away would make "why can they see this?" hard to answer.
- **`admin` is never a space role**; whoever runs one space is its Space Admin, with any global role. User accounts, creating and deleting spaces, integrations and the Firebase import
  stay with admins.
- **No role in a space: the space answers 404**, as one that does not exist. A role that is too low answers 403, as today.
- **A space role no higher than the global role has no effect.** It is kept and shown as such, so it applies again when the
  global role is lowered. The same goes for the space roles of someone made admin.

## What each role may do

Each role does everything the one before it does.

| In a space | Viewer | Editor | Developer | Space Admin | Admin |
|---|---|---|---|---|---|
| Dashboard; read contents, assets and translations, drafts included | ✓ | ✓ | ✓ | ✓ | ✓ |
| Contents: add, edit, translate, clone, move, delete, publish, unpublish | | ✓ | ✓ | ✓ | ✓ |
| Assets: upload, folders, edit, move, delete, Unsplash | | ✓ | ✓ | ✓ | ✓ |
| Translations: values, keys, labels, machine translation, Translate Locale, delete, publish | | ✓ | ✓ | ✓ | ✓ |
| Preview links of contents and translations: Links, Draft and Published JSON | | ✓ | ✓ | ✓ | ✓ |
| Schemas: the section, view, edit, import, export | | | ✓ | ✓ | ✓ |
| Translations: import and export | | | ✓ | ✓ | ✓ |
| Space Settings: name, locales, environments, API tokens, webhooks, members, Danger Zone | | | | ✓ | ✓ |
| Assets: regenerate metadata | | | | ✓ | ✓ |
| Create and delete spaces, user accounts, integrations, Firebase import | | | | | ✓ |

What changes for each role:

| Role | Gains | Loses |
|---|---|---|
| Viewer | | the Schemas section |
| Translator | | the role itself |
| Editor | preview links | the Schemas section, translation import and export |
| Developer | | Space Settings, API tokens, webhooks, delete all translations, the Open API page |
| Space Admin (new) | what the developer loses (but the Open API page), members, regenerate metadata | |
| Admin | members per space | the Open API page |

The Tasks sidebar item goes for every role that has it today (Editor and up).

The role lists follow: `TRANSLATORS` goes (its routes become `CONTENT_WRITERS`), and a new `SPACE_ADMINS` (`admin`,
`space_admin`) comes between `ADMINS` and `DEVELOPERS`, with `space_admin` in every list below it.

| Moves to | What |
|---|---|
| `SPACE_ADMINS` | `PATCH /spaces/:spaceId`, `PUT …/default-locale`; writes of locales and environments; tokens; webhooks and their logs; `DELETE …/translations`; the task kind `asset_regen_metadata`; the events `tokens`, `webhooks`, `webhook_logs` |
| `DEVELOPERS` | `GET …/translations/export/:locale`; the task kinds `translation_import` and `translation_export` |
| `CONTENT_WRITERS` | Everything `TRANSLATORS` had: a translation value, machine translation, the task kind `translation_translate`, the task routes |

### Sections

What the sidebar shows in a space:

| Role | Items |
|---|---|
| Viewer, Editor | Dashboard, Translations, Content, Assets |
| Developer | the same, and Schemas |
| Space Admin, Admin | the same, and Settings |

- **Schemas** is for Developers: the sidebar item and the route. `GET …/schemas` stays `ANY_ROLE`: the content editor and the
  Contents list are built from the schemas. The schema forms then have no read-only case.
- **Tasks** has no sidebar item for now, for any role. The tasks themselves, the pill in the action bar and the toast at the
  end stay, and so do the routes (`CONTENT_WRITERS`): **View task** in the pill and **View** in the toast open the task, the
  only place that says why it failed. An export is downloaded from its toast; whoever missed it exports again. Old tasks
  and their files can then be deleted only by opening the page by its address.
- **Webhooks** become a tab of Space Settings (`/settings/webhooks`, `/settings/webhooks/:webhookId`); the old
  `/developers/webhooks` addresses redirect. The Settings page takes its active tab from the last part of the URL, which
  is the webhook's id on its page: it has to read the tab's own part.
- **Open API** goes: the page, `POST /api/app/spaces/:spaceId/open-api`, and `@stoplight/elements` with the React it
  pulls in. `GET /api/management/v1/spaces/:spaceId/open-api` stays, for the CLI. With both gone, so is the **Developers**
  group of the sidebar.
- **Read-only screens:** a viewer is offered changes the server refuses.
  - *A document* opens in a form that looks editable: fields, adding, moving and removing blocks, the block toolbar in the
    Visual Editor, and Ctrl/Cmd + S, which saves without checking the role. All of it becomes read-only, so nothing can be
    unsaved either. Opening blocks, choosing a locale and the Visual Editor's preview go on working.
  - *Translations* offers Translate and the target locale: both are hidden with the value field.
  - *Contents*: the row menu ends with a divider that has nothing below it.
  - *Assets*: dropping a file on the list and pasting one upload without checking the role; both are for `CONTENT_WRITERS`.
    The actions menu of a folder, or of an asset without its file, is empty: no menu then. The one of a file ends with a
    divider. The empty list and the "has no file" message ask for an upload a viewer can't do.

- **Space Settings** has seven tabs: General, Locales, Visual Editor, Access Tokens, Webhooks, Members, Danger Zone. All of
  them are for Space Admins, so no button inside checks a role. The editor's hints about environments ("You can configure
  them in Settings") tell everyone else to ask a Space Admin.
- **A developer who builds a site** gets its token, the CLI's management token and a new Visual Editor environment from a
  Space Admin. The role's description in Admin → Users ("Builds the site… Space Settings…") changes with it.

### Preview links and the system token

*Links*, *Draft JSON* and *Published JSON* open the CDN API with a token. Today the web takes the newest preview or public
token of the list, which only those who manage tokens may read, and which anyone managing them can delete.

- **`tokens.system`** (boolean, default false; at most one per space, a partial unique index; type `preview`) marks the one
  the app uses for these links. The name is no marker: it can be changed.
- `POST /spaces/:spaceId/preview-token` (`CONTENT_WRITERS`) answers its value, creating the token when the space has none.
  Editors and developers get this value and not the token list.
- The list shows it with a *System* badge. It can be regenerated, not renamed or deleted, and its value is not offered for
  copying: a website uses a token of its own, so regenerating this one (someone left) breaks no site.
- Its `cacheTtl` is 0, so a link opened right after a save shows the save.
- **New spaces** start with this token only, instead of the ordinary "Auto Generated Preview Token". **Existing spaces** get
  one when a link is first opened; their auto-generated token stays an ordinary one, since sites may use it.

## Database

One new table, `tokens.system`, and `users.role` with `space_admin` and without `translator`.

```ts
/** A user's role in one space, on top of `users.role` (their global role): the higher one applies. */
export const spaceMembers = pgTable(
  'space_members',
  {
    spaceId: spaceId(), // on delete cascade
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: values(SPACE_ROLES) }).notNull(),
    ...timestamps,
  },
  t => [
    primaryKey({ columns: [t.spaceId, t.userId] }),
    index('space_members_user_idx').on(t.userId),
    oneOf('space_members_role_check', t.role, SPACE_ROLES),
  ],
);
```

With it: `shared/entities/space-member.entity.ts`, the relations (`users.spaceMembers`, `spaces.spaceMembers`, and
`spaceMembers.user` / `.space`), and a generated migration (0000 and 0001 are released and must not change).

**Upgrade:** every other user keeps their global role, with what it now may do (the table above). Nobody gains
access to more data or more to change by upgrading (editors get the preview links, to contents they can read already):

- **Translators become viewers** (in the migration). Whoever goes on translating is made an Editor, which also lets them
  publish and delete.
- **Editors** who import or export translations are made Developers.
- **Developers** who manage settings, tokens or webhooks are made Space Admins.

The upgrade notes say this first, with what to check before upgrading.

**Going back** to an older version loses access, never grants it: it ignores `space_members`, and `space_admin` is in none
of its lists.

## Shared contract (`packages/shared`)

- `USER_ROLES` gets `space_admin` and loses `translator`; `SPACE_ROLES` / `SpaceRole`: `USER_ROLES` without `admin`.
- `highestRole(a, b)` in `roles.ts`. It relies on the order of `USER_ROLES`, highest first (`space_admin` after
  `admin`); a test checks that order against the nesting of the role lists.
- `SpaceMember { spaceId, userId, role, createdAt, updatedAt, space?, user? }`, and `User.spaceMembers?`.
- `SpaceSummary { id, name, role }`: what `GET /spaces/names` answers, `role` being the caller's role in that space.

## Server

### One place decides the role

A new `SpaceAccessService` in `auth/` (with a `SpaceMemberLookupRepository`) is the only code that turns a user into a
role in a space:

```ts
/** The user's role in the space: the higher of `users.role` and their `space_members` row; `null`: no access. */
findRole(user: AccessUser, spaceId: string): Promise<UserRole | null>;
/** The user's own `space_members`, by space id; empty for whom none could add anything. */
findSpaceRoles(user: AccessUser): Promise<ReadonlyMap<string, SpaceRole>>;
```

`findRole` reads nothing for an admin or a global space admin, since no space role is higher. For
everyone else it is one lookup by primary key per request.

### `AuthGuard`

Apart from the rights that move between the roles, the `@RequireRole` of a route stays. What changes is which role it is
checked against:

```ts
const spaceId = (request.params as Record<string, string>)['spaceId'];
request.role = spaceId === undefined ? user.role : await this.spaceAccessService.findRole(user, spaceId);
if (hasRole({ role: request.role }, roles)) return true;
if (spaceId !== undefined && !request.role) throw new NotFoundException('Space not found');
throw new ForbiddenException();
```

- Guards run before pipes: `findRole` treats a `spaceId` that is no UUID as a space without a member, never sending it to
  Postgres.
- Handlers get the role with `@CurrentRole()`. Code that still reads `user.role` inside a space sees a role that is too
  low, never too high, so a forgotten place refuses instead of letting someone in.

### Routes without a space

A space role can't be checked where no space is named. Five controllers or routes let in more than admins today:

| Today | Becomes |
|---|---|
| `POST /api/app/translate` | `POST /api/app/spaces/:spaceId/translate` |
| `/api/app/plugins/unsplash/{search,random}` | `/api/app/spaces/:spaceId/plugins/unsplash/{search,random}` |
| `GET /api/app/spaces/names` (`ANY_ROLE`) | `@SignedIn()`: only the spaces the caller has a role in, `[]` for none |
| `GET /api/app/locales` (`ANY_ROLE`) | `@SignedIn()`: a fixed catalog, nothing of a space |
| `GET /api/app/events` (`ANY_ROLE`) | `@SignedIn()`: filtered event by event (below) |

Three new rules in `architecture.test.ts` keep it that way: a route without `:spaceId` declares `ADMINS` or `@SignedIn`, a
route with `:spaceId` never `@SignedIn`, and feature code does not read `user.role`.

The App API serves only the web app that ships with it, so moving routes breaks no integration. The CDN and Management
APIs are not touched: their tokens belong to one space already.

### Tasks

`assertCanManage` and `taskKindsFor` take the role from `@CurrentRole()` instead of the user (`TaskController`,
`TaskLogController`, `TaskService`, `TaskLogService`). `TASK_KIND_ROLES` changes as listed above.

### Change streams

`EventStreamService` opens a stream with the user's role and, below space admin, their space roles. `canReceive` then
checks:

| Event | Role it is checked against |
|---|---|
| in a space | the role in that space |
| `spaces` (global) | the role in the space it names, so nobody hears of a space they can't open |
| `users` | the user's own events always; others: admins |
| `integrations` | any role, global or in a space |
| any other | admins, as today (a new entity fails closed) |

- `stillAllowed` compares the space roles too: the one of its space on a space stream, all of them on the global one. A
  changed role ends the stream, the browser reconnects and reads everything again, as it does today for `users.role`.
- A user without any role may now open the global stream and hears only of their own account, so the app opens up as soon
  as an admin gives them access.

### Giving roles

| Route | For | Does |
|---|---|---|
| `GET /spaces/:spaceId/members` | `SPACE_ADMINS` | One `Page<User>` of everyone with access: a global role or one in this space (`?search=`, sorts `email`, `name`). Each user carries `role` and, in `spaceMembers`, only their row in this space |
| `POST /spaces/:spaceId/members` | `SPACE_ADMINS` | `SpaceMemberCreate { email, role }`: the exact email of an existing account; 404 when there is none, 409 when they have a role there |
| `PUT /spaces/:spaceId/members/:userId` | `SPACE_ADMINS` | `SpaceMemberUpdate { role }` |
| `DELETE /spaces/:spaceId/members/:userId` | `SPACE_ADMINS` | Takes the space role away; the global role stays |
| `POST /users`, `PATCH /users/:id` | `ADMINS` | Take an optional `spaceMembers: { spaceId, role }[]`, saved in the same transaction. On a change it **replaces** the user's list; left out, the list is kept. A space named twice, or one that does not exist, is a 400 |

- **What a Space Admin may do with members:** give any space role, Space Admin included, in their own space, change it and
  take it away, their own too. They can't create or disable accounts, reset passwords, change a global role, or
  list the installation's users: they add people by exact email. A space may be left without a Space Admin; admins
  always have access.
- The member routes are the spaces module's (`space-member.controller.ts` / `.service.ts` / `.repository.ts`); Admin →
  Users writes through its own `UserRepository`.
- Both publish the same two events in their transaction, through one function in `shared/data-rules/space-members.ts`: a
  global `users` event for the user (their own streams, Admin → Users) and a `space_members` event in the space, for
  `SPACE_ADMINS` (the Members tab; a Space Admin doesn't hear other users' `users` events). A change of a global role
  reaches only the first: the Members tab shows it when it is opened again.
- "At least one active admin" is unchanged: space roles never count for it.

## Web

**One role for the page.** `SpaceStore` gets a computed `role`: the selected space's role from the `GET /spaces/names`
list, or `UserStore.role` when no space is selected. The `hasRole` pipe, `roleGuard` and `taskKindsFor` (Tasks page,
active tasks) read it (`canRead` went: a listed space is one the user may read), so the 40 or so places in the templates that name a role list stay as they are. Admin
pages are safe with it: `admin` is never a space role.

- The parent route's `spaceSelectionGuard` has selected the URL's space before a child's `roleGuard` runs. The test must
  cover a deep link into a space with another role than the remembered one.
- `UserStore` reads `/api/auth/me` again on its own `users` event, so a changed global role shows without a reload
  too.
- When the open space leaves the list, the app goes to another space, or to Welcome when there is none. Today the store
  selects another space but nothing navigates: check it for deleted spaces as well.
- "Please contact your administrator…" shows when the user has no global role **and** no space.

### Screens

- **Admin → Users → Add User / Edit:** *Global role*, a list with what the chosen role may do below it, then *Space roles*:
  rows of a space (a list with a search) and a role, added and removed, saved with the dialog. A space role that has no
  effect says so and is saved all the same. For an admin the rows are not shown, and kept.
- **Admin → Users list:** the columns *Global Role* and *Space Roles*: a badge per space with the role in it, two of them and
  `+3` for the rest (tooltip), muted when it has no effect. An active user with neither shows *No access yet*.
- **Space Settings → Members** (a tab for Space Admins, as all of Space Settings): everyone who may open the space, with
  *Role in This Space* and *Comes From*: *Space role* or *Global role*, and the other one below when there is one. Add
  someone by email (an unknown one is said in the dialog), change or remove a space role. Someone with a global role can be
  given a higher space role; the global role itself changes only in Admin → Users, and the confirmation of a removal says
  that it stays.
- **Me:** the global role, and the user's spaces with the role in each and where it comes from. None are listed for an admin.
- **Texts of the roles** (`user-role.model.ts`, shown in all of these): Space Admin added, Translator removed, and the others
  follow the table above.
- **Dashboard:** the route has `roleGuard(ANY_ROLE)`, the only one of a space that had no guard.

## API tokens of someone who left

Taking a space role away ends the person's own access at once, not the space's tokens: they belong to the space, and
the sites and scripts using them must go on working. A former Space Admin may still know their values.

- **`tokens.created_by_id`** (nullable, set null when the user goes; null for existing and automatic tokens) and a
  *Created by* column under Access Tokens.
- That names the management tokens someone holds, since their value is shown once, to whoever creates or regenerates them:
  regenerating sets the column too. Other public and preview tokens can be read by every Space Admin of the space, so
  *Created by* does not say who knows them.
- Removing a Space Admin, or lowering their role, reminds whoever does it to check the tokens.

## Tests

- **`roles.test.ts`:** the table above, every role list with a space role, a global role, and both. The
  user without a role now gets 404 on the routes of a space instead of 403.
- **New `space-members.test.ts`:** a member of space A gets 404 on every kind of route of space B and on an unknown
  space, with the same body; names lists A only; adding, changing and removing apply on the next request; deleting the
  user or the space removes the rows; an unknown space rolls the user's whole change back.
- **`app-events.test.ts`:** no event of space B on either stream; a stream ends when the space role changes or goes.
- **Members:** a Space Admin manages their own space only, never a global role; an unknown email is a 404.
- **System token:** one per space, also when two links are opened at once; not renamed, not deleted; an editor gets its
  value and no list, a viewer neither; an existing space's auto-generated token is untouched.
- **Migration:** a translator comes out a viewer.
- **`tasks-roles.test.ts`:** task kinds follow the role in the space.
- **e2e:** `role-matrix.spec.ts` gets principals with a role in one space (their space passes by role, another answers
  404). `createUser` takes `spaceMembers`. New flows: a freelancer with one space, switching between two spaces with
  different roles (menus follow), the Members tab, access given while the page is open.

## Phases

Each ends green and can be merged alone. **Phases 1 to 4 are released together:** before phase 2 the web would hide
everything from a user with space roles only, and before phase 4 only Space Admins and
admins have preview links.

1. **Server (done):** table, `space_admin` and the moved rights, shared contract, `SpaceAccessService`, guard, moved routes (with
   the web's two services), tasks, streams, member routes. In the web, the buttons, routes and sidebar items whose endpoints changed roles, and the
   role texts and cards.
2. **Web, role per space (done):** `SpaceStore.role`, pipe, guard, live changes.
3. **Screens (done):** user dialogs and list, Members tab, Me. Docs: User Roles, Admin → Users, Space Settings, upgrade notes, and
   `docs/concepts.md`.
4. **Sections and links (done):** Webhooks into Space Settings, Open API and the Developers group out, the Tasks item out, the
   system token, the read-only screens. The Visual Editor tells the page that the user only reads (`readOnly` on
   `enterSchema`), so the page shows no toolbar on the selected block.
5. **Tokens:** `created_by_id`, the column, the reminder.

## Left out of the first version

- **Translator**, removed here: a role that edits translations without the right to publish and delete.
- **Author**, who writes and can't publish. More than a value in the lists: renaming, moving or deleting a published
  document changes the live site at once, so an author would have to be kept from those too.

Also left out: roles per locale or content folder, groups of users, custom roles, and inviting by email.
