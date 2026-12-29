/*
 * Who may do what: a role in every space (`User.role`), a role per space (`SpaceMember.role`), no permission list
 * (docs/frontend-permissions.md); in a space the higher of the two applies (`highestRole`). A route or a screen names the
 * roles it lets in, by one of the lists below, so the server (`@RequireRole`) and the web (`roleGuard`, `hasRole`) read
 * the same definition. The lists nest: each one is the next with one role more. `admin` is in every list it belongs to,
 * never let in implicitly.
 */

import { USER_ROLES, type UserRole } from './models/user.model.js';

/** A role in the space: reading it and everything in it (contents, assets, schemas, translations). */
export const ANY_ROLE = ['admin', 'space_admin', 'developer', 'editor', 'viewer'] as const satisfies readonly UserRole[];

/** Contents, assets and translations (values, keys, labels, machine translation), publishing. */
export const CONTENT_WRITERS = ['admin', 'space_admin', 'developer', 'editor'] as const satisfies readonly UserRole[];

/** Schemas (the section), import and export of schemas and translations. */
export const DEVELOPERS = ['admin', 'space_admin', 'developer'] as const satisfies readonly UserRole[];

/** Space Settings (name, locales, environments, API tokens, members), webhooks, regenerating asset metadata. */
export const SPACE_ADMINS = ['admin', 'space_admin'] as const satisfies readonly UserRole[];

/** Users, creating and deleting spaces, integrations, the Firebase import. */
export const ADMINS = ['admin'] as const satisfies readonly UserRole[];

/** Whether `user` holds `roles` (one role, or any of a list). No user, or no role: never. */
export function hasRole(user: { role?: UserRole | null } | null | undefined, roles: UserRole | readonly UserRole[]): boolean {
  const role = user?.role;
  if (!role) return false;
  return typeof roles === 'string' ? roles === role : roles.includes(role);
}

/** The higher of two roles (`USER_ROLES` is ordered, highest first): a user's role in a space, of their global role and their space role there. */
export function highestRole(a: UserRole | null | undefined, b: UserRole | null | undefined): UserRole | null {
  return USER_ROLES.find(role => role === a || role === b) ?? null;
}

/** The lists by name, for templates (`'CONTENT_WRITERS' | hasRole`) and other places that name one as a string. */
export const ROLE_LISTS = { ANY_ROLE, CONTENT_WRITERS, DEVELOPERS, SPACE_ADMINS, ADMINS } as const;
export type RoleListName = keyof typeof ROLE_LISTS;
