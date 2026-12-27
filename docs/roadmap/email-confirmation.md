# Confirming a new email address (TODO)

> Status: to do (2026-12-13), from the 5.0.0 release review; not needed for 5.0.0. Related: [Me](../features/me.md) ·
> [Admin → Users](../features/admin/admin-users.md) · [Configuration: sign-in](../deployment/configuration.md#sign-in)

A user changes their own email in their profile (`PUT /api/app/me/email`) and the new address is used at once. Nothing
proves they own it.

## What already guards it

- The current password is required, so a session left open is not enough.
- Every other session of the user ends, and their unused password reset links are voided.
- The new address is stored unverified (`email_verified = false`).
- With SMTP, the old address is told where the account went ("Your Localess email was changed").
- A taken address is refused (409), also when two requests race (the unique index decides).

## What is missing

- **Ownership:** a typo, or an address the user doesn't control, becomes the account's sign-in and reset address at once.
  The user can still sign in with it (the password did not change), but "Forgot password?" mails go to it.
- **`email_verified` only shows:** the Me page ("Email Verified") and the badge in Admin → Users read it, nothing gates on
  it. Only the first admin is created verified; users an admin adds and every changed address are unverified, and
  nothing ever verifies them.

## To decide

- **The flow with SMTP:** keep the old address until the new one is confirmed: store a pending address and a one-time
  token (hashed, short-lived, as the reset links), mail a link to the new address, switch on confirm. Or switch at once
  and mark it verified on confirm.
- **Without SMTP** (it is optional): change at once, as today, or only by an admin, which needs a new Admin → Users
  action (today it changes the role only, `zUserUpdate`). The profile dialog must say which applies.
- **What `email_verified` gates**, if anything (password reset mails?), and whether confirming sets it.
- **The old address's notice:** add a link to undo the change while it is pending.
