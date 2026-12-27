# Admin — Users Module

> Parent: [Admin Overview](overview.md) · Related: [User Roles](../../frontend-permissions.md)

## Purpose

Manage all platform users — add new users, give each one role (Admin, Developer, Editor, Translator, Viewer, or none), disable or enable sign-in, delete users, and hand out password reset links. For admins only.

## Route

```
/features/admin/users             [ADMINS]
```

## Key Files

```
apps/web/src/app/features/admin/users/
  users.component.ts/html/scss       ← main user list
  user-dialog/                       ← edit the role
  user-role-choice/                  ← the role as choice cards (both dialogs)
  user-add-dialog/                ← add a new user
apps/web/src/app/shared/models/user-role.model.ts
                                     ← USER_ROLE_OPTIONS (the roles with a label, an icon and what each may do), roleLabel()
```

## UsersComponent

Displays one page of users (`ll-table`, `ll-paginator`), paged, sorted and searched on the server: `GET /api/app/users` answers a `Page<User>` (`?page=&size=&sort=&direction=`, `?search=` on email or display name, `?active=active|inactive`; sorts: `email` (default), `name`, `role`, `createdAt`, `updatedAt`). A `PagedList` (`core/utils/paged-list.ts`) holds the query.

**Injected services:** `HlmDialogService`, `ChangeDetectorRef`, `NotificationService`, `UserService`, `Injector`, `UserStore`

The **Sign-in** column shows a mail icon when the user has a password (`hasPassword`), and *No password* otherwise: such a user can't sign in until they open a password reset link (⋮ → Copy password reset link).

**Key behaviour:**
- `loadData()` — fetches the current page of users via `UserService`, again whenever the query changes
- `onFilterChange(value: FilterToolbarValue)` — sends the toolbar's search and the Active filter to the server, from the first page; `onSortChange()` sends the sorted column and direction
- `openAddDialog()` — opens `UserAddDialogComponent`
- `openEditDialog(user)` — opens `UserDialogComponent` to change the role
- `openDeleteDialog(user)` — opens `ConfirmationDialogComponent`, then deletes
- `toggleDisabled(user)` — **Disable** (after a confirmation) or **Enable** via `UserService.updateStatus()` (`PATCH /api/app/users/:id/status` `{ disabled }`). Disabling deletes the user's sessions, so they are signed out at once; sign-in is refused while `users.disabled` is set, and the list shows them as *inactive*. Offered on every user but the caller's own account (`canChangeStatus()`); the server refuses that too (403). Replaces the Firebase Authentication console's "Disable account". There is no **Lock** since 5.0.0: Firebase's locked user could sign in but not change their own profile, email or password (for a shared demo login); give such people their own Viewer accounts instead ([Database structure](../../roadmap/database-structure.md#users-and-sign-in)).
- `copyPasswordResetLink(user)` — calls `UserService.createPasswordResetLink()` (`POST /api/app/users/:id/password-reset-link`) and copies the returned one-hour reset link to the clipboard. A link is single-use, and the user's unused links stop working when their password or email changes, another of their links is used, or they are disabled (`voidPasswordResetLinks`); creating a new link leaves earlier ones valid. This is how passwords get reset when the server has no SMTP configured. Admins only, as every route of the page

The list is live: `UserService.findAll(params)` is a `liveQuery` that reads the current page again on `users` change events from the SSE stream. There is no "Sync" action any more — the role lives only in the `users` table, so there is nothing to sync.

## Dialogs

### UserAddDialogComponent
Creates a new user (row in `users`, argon2id password in `user_credentials` when one is given) with its role (or none)
via `POST /api/app/users`.

Form fields: `email`, `password` (optional), `passwordChangeRequired` (**Change password at first sign-in**, ticked by
default, shown once a password is typed), `displayName`, `role` (None or one of the five)

An email another user has (whatever its case) is refused with 409 *A user with this email already exists*. The server
checks it first, and the unique index on `lower(email)` decides when two requests for one address pass that check at
once (`UserRepository` turns the violation into the same 409; nothing of the losing request is saved).

Without a password, nothing but `email`, `displayName` and `role` is sent, and the user can't sign in yet: copy a
password reset link (⋮ → **Copy password reset link**) and send it to them, and it sets their first password. The admin knows a password they typed, so by default the user must choose
their own at the first sign-in: they see only the "Choose a new password" form (`/auth/password`) and the server
refuses everything else (403 `PASSWORD_CHANGE_REQUIRED`) until then. Unticked, the password is the user's from the
start.

### UserDialogComponent
Changes an existing user's role.

Form field: `role`

Both dialogs show the role as choice cards (`UserRoleChoiceComponent`, as Create Space shows its templates): None first, then the five roles, each card with its icon and what the role may do (`USER_ROLE_OPTIONS`, the same text as the table in [User Roles](../../frontend-permissions.md)). None is the form's `''` and is answered as `null`.

**The last active admin stays.** At least one user with the Admin role who is not disabled always remains: removing the role from the last one (their own included), disabling them or deleting them is refused with 409 *At least one active admin must remain*, which the list shows under the error toast. Disabled admins don't count. The server checks this with the active admins' rows locked (`UserRepository`), so two admins removing each other at once can't both succeed.

**Admins only.** The route (`roleGuard(ADMINS)`) and every server route (`@RequireRole(ADMINS)`): there are no partial user managers. See [User Roles](../../frontend-permissions.md) for what each role may do.
