import type { TokenType, UserRole } from '@localess/shared';
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'localess:isPublic';
export const REQUIRED_ROLES = 'localess:requiredRoles';
export const SIGNED_IN = 'localess:signedIn';
export const BEFORE_PASSWORD_CHANGE = 'localess:beforePasswordChange';

/** Routes authenticated by an API token, not a session: `AuthGuard` leaves them to their own guard. */
export const AUTH_KIND = 'localess:authKind';
export type AuthKind = 'cdn-token' | 'management-token';
export const CDN_TOKEN_RULE = 'localess:cdnTokenRule';
/** The oldest `@localess/cli` a Management API controller answers. */
export const MINIMUM_CLI_VERSION = 'localess:minimumCliVersion';

/** The token type a CDN route needs, without and with `?version` (drafts), and why (the 403 `reason`). */
export interface CdnTokenRule {
  published: TokenType;
  draft: TokenType;
  reason: { published: string; draft: string };
}

/** No session and no token (login, health, CDN assets). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * The signed-in user's role (in the space of a route with `:spaceId`, else the global one) must be `roles`, or one of the list: `@RequireRole('admin')`, `@RequireRole(CONTENT_WRITERS)`
 * (the lists of `@localess/shared` `roles.ts`, which the web's guards read too). `admin` passes only where it is named.
 * On a method it replaces the controller's. Every session route declares this or `@SignedIn()`: one with neither is refused.
 */
export const RequireRole = (roles: UserRole | readonly UserRole[]) =>
  SetMetadata(REQUIRED_ROLES, typeof roles === 'string' ? [roles] : [...roles]);

/**
 * Any signed-in session, with a role or without one (an invited user with no access yet): the own profile, who is signed
 * in, and what answers each user only what they may see (their spaces, the global change stream). Never on a route with
 * `:spaceId`: it would let in users without a role there. Declared on purpose, so a route that forgot its `@RequireRole` is refused instead of open to every session.
 */
export const SignedIn = () => SetMetadata(SIGNED_IN, true);

/**
 * Reachable while the user must still replace a password someone else chose (`passwordChangeRequired`): who is signed
 * in and changing the password. Every other session route answers 403 `PASSWORD_CHANGE_REQUIRED` until then.
 */
export const AllowBeforePasswordChange = () => SetMetadata(BEFORE_PASSWORD_CHANGE, true);
