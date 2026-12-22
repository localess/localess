# Social login (Google, Microsoft): removed in 5.0.0

> Related: [Configuration](../deployment/configuration.md#sign-in) · [Admin → Users](../features/admin/admin-users.md) ·
> [Updates](../deployment/updates.md#upgrade-notes) · [Database structure](database-structure.md#users-and-sign-in)

**Status:** removed from the community edition in 5.0.0. Sign-in is by email and password only. It may come back later,
in another edition.

## What changed

- **Removed:** the Google and Microsoft buttons on the login page; `GET /api/auth/oauth/:provider` and its callback;
  `auth.providers` in `GET /api/config`; `identities` on users in the App API; the provider icons in Admin → Users and
  the "linked to an external provider" line on the Me page; the `LOCALESS_AUTH_PROVIDERS`,
  `LOCALESS_AUTH_CUSTOM_DOMAIN`, `LOCALESS_AUTH_AUTO_REGISTER`, `LOCALESS_GOOGLE_CLIENT_ID` / `_SECRET` / `_ISSUER` and
  `LOCALESS_MICROSOFT_CLIENT_ID` / `_SECRET` / `_ISSUER` variables (ignored when set); the `oauth sign-in` line of
  `localess check`; the `openid-client` and `oauth2-mock-server` dependencies.
- **Database:** the `user_identities` table is gone from the schema (`0000_init.sql`, regenerated before the first
  release: no released install ever had it, so no migration drops it).
- **Users without a password:** an admin adds them with the password left empty, then copies a password reset link
  (Admin → Users → ⋮ → **Copy password reset link**, no SMTP needed) and sends it; with SMTP, "Forgot password?" works
  too. The Users list shows *No password* until then.
- **Email and password changes** on the Me page always ask for the current password (`currentPassword` is required by
  `PUT /api/app/me/email` and `PUT /api/app/me/password`). The recent-sign-in fallback for accounts without a password
  (`RECENT_SIGN_IN_REQUIRED`, `SessionService.isRecent`) went with it.

## Bringing it back

The last commit with the feature is `3cff115` (on `dev`, the parent of the removal, `e8fd7f0`). What it had:

- `apps/server/src/auth/services/oauth.service.ts` and `controllers/oauth.controller.ts`: OIDC authorization code with
  PKCE, state and nonce (`openid-client`), the flow kept in a signed cookie; accounts matched by provider subject, then
  by verified email; Google's `hd` and Microsoft's tenant (`LOCALESS_AUTH_CUSTOM_DOMAIN`) verified on the token;
  Microsoft single-tenant only; new accounts only with `LOCALESS_AUTH_AUTO_REGISTER`; a password still to be changed
  deleted on the first provider sign-in.
- `user_identities` (`provider`, `provider_subject`, `user_id`, `created_at`) and `USER_SIGN_IN.identities`.
- Server tests (`test/oauth.test.ts`) and e2e tests (`apps/e2e/tests/auth/oauth.spec.ts`) against `oauth2-mock-server`
  started next to the server (`apps/e2e/scripts/start-server.mjs`).

Fix before shipping it again: the `returnTo` check (`safeReturnTo`) accepted `/%09/evil.example`, which browsers read as
`//evil.example` after stripping the tab, so a crafted sign-in link could send someone off-site after a successful
sign-in. Check it with the WHATWG URL parser against the app's origin instead of string prefixes.
