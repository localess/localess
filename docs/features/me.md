# Me Module — User Profile

> Related: [Frontend Architecture](../frontend-architecture.md) · [Frontend State](../frontend-state.md)

## Purpose

Allows the currently logged-in user to view and manage their own profile — display name, photo, email address, and password. Not tied to any specific space.

## Route

```
/features/me    [authenticated — no own guard; covered by the parent `features` route's `authGuard` (app-routing.ts)]
```

## Key Files

```
apps/web/src/app/features/me/
  me.component.ts/html/scss      ← profile page
  me-dialog/                     ← edit display name + photo URL
  me-email-dialog/               ← update email address
  me-password-dialog/            ← change password
```

## MeComponent

Displays the current user's profile card — avatar, name, email, email-verified status and **global role** with what it may do. Below it **Your spaces**: every space the user may open, with their role in it and whether that comes from the global role or a space role; an admin, who opens them all, gets no list. Reads the user from `UserStore` and the spaces from `SpaceStore` (`GET /api/app/spaces/names` answers the role in each).

**Injected services:** `HlmDialogService`, `NotificationService`, `MeService`, `UserStore`

**Key behaviour:**
- `openEditDialog()` — opens `MeDialogComponent` to update display name and profile photo URL
- `openUpdateEmailDialog()` — opens `MeEmailDialogComponent`
- `openUpdatePasswordDialog()` — opens `MePasswordDialogComponent`

## Dialogs

### MeDialogComponent
Form: `displayName` (optional, up to 100 characters: `USER_DISPLAY_NAME_MAX_LENGTH`), `photoUrl` (plain URL text field — no upload; an http(s) URL, `''` clears it). `UserValidator` (`shared/validators`) checks both with the server's rules, before the dialog closes. The Me bodies are strict: an unknown field is a 400.

### MeEmailDialogComponent
Form: `currentPassword` and `newEmail`, both required. Calls `MeService.updateEmail()` (`PUT /api/app/me/email`); `UserStore` takes the user it answers. The server checks the current password, rejects an address another user already has (409, also when another request takes it at the same moment: the unique
index decides, see [Admin → Users](admin/admin-users.md)), and marks the new address unverified. It then signs out every other session of the user, voids their unused password reset links (they went to the old address) and, with SMTP, tells the old address where the account went ("Your Localess email was changed", sent in the background).

### MePasswordDialogComponent
Form: `currentPassword` and `newPassword` (min length 6), both required. Calls `MeService.updatePassword()` (`PUT /api/app/me/password`). Changing the password signs out every other session of the user and voids their unused password reset links.

The same `PUT /api/app/me/password` serves the first sign-in with a password someone else chose
(`/auth/password`, `PasswordChangeComponent` in `auth/`); there the new password must differ from the current one (the
server checks that on every change).

Both routes require the current password (400 without one, 403 when it is wrong), so a borrowed session can't move the
email or set a password. An account without a password has nothing to confirm with and is refused too: it gets one from
a password reset link. Until 5.0.0, Google and Microsoft accounts without a password could do both from a session signed
in within the last 10 minutes (`RECENT_SIGN_IN_REQUIRED`); that went with [social login](../roadmap/social-login.md).

> There is no confirm field and no verification email is sent (to decide: [Confirming a new email address](../roadmap/email-confirmation.md)). A wrong current password is answered with 403 (not 401, which would sign the user out); `MeComponent` shows the server's message in the error toast.

## Services Used

| Service | Purpose |
|---------|---------|
| `MeService` | Update display name / photo (`PATCH /api/app/me`), email (`PUT /api/app/me/email`), password (`PUT /api/app/me/password`); `UserStore` takes the user the profile and email changes answer (who is signed in is `GET /api/auth/me`) |
| `NotificationService` | Toast feedback |
| `UserStore` | Read current user state (email, how they sign in, displayName, global role) |
| `SpaceStore` | The user's spaces with their role in each |
