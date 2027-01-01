# Admin — Users Module

> Parent: [Admin Overview](overview.md) · Related: [User Roles](../../frontend-permissions.md)

## Purpose

Manage all platform users — add new users, give each a **global role**, which applies in every space (Admin, Space Admin, Developer, Editor, Viewer, or none), and **space roles**, each in one space (see [User Roles](../../frontend-permissions.md)), disable or enable sign-in, delete users, and hand out password reset links. For admins only.

## Route

```
/features/admin/users             [ADMINS]
```

## Key Files

```
apps/web/src/app/features/admin/users/
  users.component.ts/html/scss       ← main user list
  user-dialog/                       ← edit the global role and the space roles
  user-access/                       ← the two as a form (both dialogs): user-access.component, space-picker.component,
                                       user-access.model (`userAccessForm()`, `toUserAccess()`)
  user-add-dialog/                   ← add a new user
apps/web/src/app/shared/models/user-role.model.ts
                                     ← USER_ROLE_OPTIONS (the roles with a label, an icon and what each may do), roleLabel(), hasNoEffect()
apps/web/src/app/shared/components/role-select/, role-label/
                                     ← the list of roles, a role with its icon (also in Space Settings → Members and Me)
```

## UsersComponent

Displays one page of users (`ll-table`, `ll-paginator`), paged, sorted and searched on the server: `GET /api/app/users` answers a `Page<User>` (`?page=&size=&sort=&direction=`, `?search=` on email or display name, `?active=active|inactive`; sorts: `email` (default), `name`, `role`, `createdAt`, `updatedAt`). A `PagedList` (`core/utils/paged-list.ts`) holds the query.

**Injected services:** `HlmDialogService`, `ChangeDetectorRef`, `NotificationService`, `UserService`, `Injector`, `UserStore`

The **Global Role** and **Space Roles** columns show who may do what: a badge per space (*Marketing: Editor*), two of them and `+3` for
the rest, named in its tooltip. A space role that gives no more than the global role is muted, `—` stands for none, and an
active user with neither role shows *No access yet*. An admin's space roles are not listed: they add nothing.

The **Sign-in** column shows a mail icon when the user has a password (`hasPassword`), and *No password* otherwise: such a user can't sign in until they open a password reset link (⋮ → Copy password reset link).

**Key behaviour:**
- `loadData()` — fetches the current page of users via `UserService`, again whenever the query changes
- `onFilterChange(value: FilterToolbarValue)` — sends the toolbar's search and the Active filter to the server, from the first page; `onSortChange()` sends the sorted column and direction
- `openAddDialog()` — opens `UserAddDialogComponent`
- `openEditDialog(user)` — opens `UserDialogComponent` to change the global role and the space roles
- `openDeleteDialog(user)` — opens `ConfirmationDialogComponent`, then deletes
- `toggleDisabled(user)` — **Disable** (after a confirmation) or **Enable** via `UserService.updateStatus()` (`PATCH /api/app/users/:id/status` `{ disabled }`). Disabling deletes the user's sessions, so they are signed out at once; sign-in is refused while `users.disabled` is set, and the list shows them as *inactive*. Offered on every user but the caller's own account (`canChangeStatus()`); the server refuses that too (403). Replaces the Firebase Authentication console's "Disable account". There is no **Lock** since 5.0.0: Firebase's locked user could sign in but not change their own profile, email or password (for a shared demo login); give such people their own Viewer accounts instead ([Database structure](../../roadmap/database-structure.md#users-and-sign-in)).
- `copyPasswordResetLink(user)` — calls `UserService.createPasswordResetLink()` (`POST /api/app/users/:id/password-reset-link`) and copies the returned one-hour reset link to the clipboard. A link is single-use, and the user's unused links stop working when their password or email changes, another of their links is used, or they are disabled (`voidPasswordResetLinks`); creating a new link leaves earlier ones valid. This is how passwords get reset when the server has no SMTP configured. Admins only, as every route of the page

The list is live: `UserService.findAll(params)` is a `liveQuery` that reads the current page again on `users` change events from the SSE stream. There is no "Sync" action any more — the role lives only in the `users` table, so there is nothing to sync.

## Dialogs

### UserAddDialogComponent
Creates a new user (row in `users`, argon2id password in `user_credentials` when one is given) with its global role (or
none) and space roles via `POST /api/app/users`.

Form fields: `email`, `password` (optional), `passwordChangeRequired` (**Change password at first sign-in**, ticked by
default, shown once a password is typed), `displayName` (optional, up to 100 characters), `access` (`role`: None or one of
the five; `spaceMembers`: a space and a role each)

An email another user has (whatever its case) is refused with 409 *A user with this email already exists*. The server
checks it first, and the unique index on `lower(email)` decides when two requests for one address pass that check at
once (`UserRepository` turns the violation into the same 409; nothing of the losing request is saved).

Without a password, nothing but `email`, `displayName`, `role` and `spaceMembers` is sent, and the user can't sign in yet: copy a
password reset link (⋮ → **Copy password reset link**) and send it to them, and it sets their first password. The admin knows a password they typed, so by default the user must choose
their own at the first sign-in: they see only the "Choose a new password" form (`/auth/password`) and the server
refuses everything else (403 `PASSWORD_CHANGE_REQUIRED`) until then. Unticked, the password is the user's from the
start.

### UserDialogComponent
Changes an existing user's global role and space roles (`PATCH /api/app/users/:id` `{ role, spaceMembers }`). Its title is
the user's email. `spaceMembers` replaces the user's whole list, so it is sent only when it was changed here: a role a space
admin gave meanwhile is not undone by saving another global role.

### Global role and space roles (`UserAccessComponent`)

- **Global role** (`ll-role-select`): None, then the five roles from least to most access, with what the chosen one may do
  below the list (`USER_ROLE_OPTIONS`, the same text as the table in [User Roles](../../frontend-permissions.md)). The list
  holds `'none'` for None (Spartan's select does not choose a `null` item with the keyboard); it is sent as `null`.
- **Space roles**: a row per space, **Add space** for another. A space is chosen from a list with a search, which leaves out
  the spaces the other rows name; Save waits until every row names one. Admin is not offered: it is a global role only.
- A space role no higher than the global role says *No effect: the global role … already gives as much.* and is saved all the
  same: it applies again when the global role is lowered.
- For an **admin** the rows are not shown ("An admin has full access to every space."). Their space roles are kept.

### Tokens they may still have

A user who managed the tokens of a space (Space Admin there, by either kind of role, or Admin) may still know their values, and
[tokens work on](../../auth-tokens.md#who-created-a-token). So lowering that role in the edit dialog, **Disable** and **Delete** show
a reminder (`ll-token-reminder`, `lostTokenAccess()` in `shared/models/token-reminder.model.ts`) with the spaces to check: up
to three by name, or *every space* for a global role. **Delete** also says that *Created By* is empty on their tokens
afterwards, so check first. Roles that never managed tokens show none.

**The last active admin stays.** At least one user with the Admin role who is not disabled always remains: removing the role from the last one (their own included), disabling them or deleting them is refused with 409 *At least one active admin must remain*, which the list shows under the error toast. Disabled admins don't count. The server checks this with the active admins' rows locked (`UserRepository`), so two admins removing each other at once can't both succeed.

**Admins only.** The route (`roleGuard(ADMINS)`) and every server route (`@RequireRole(ADMINS)`): there are no partial user managers. See [User Roles](../../frontend-permissions.md) for what each role may do.
