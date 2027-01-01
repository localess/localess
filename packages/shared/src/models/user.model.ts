import type { SpaceMember } from './space.model.js';
import type { Timestamp } from './timestamp.js';

/**
 * A user as the App API answers it: the `users` row, with whether they have a password. `hasPassword` comes with every
 * answer about a user and stands for the `user_credentials` row, whose hash is never sent; without one, the user can't
 * sign in until a password reset link sets it.
 */
export interface User {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  photoUrl?: string;
  disabled: boolean;
  /** The role in every space. Absent: none, the user opens only the spaces they are a member of. */
  role?: UserRole;
  /** The roles in single spaces, on top of `role`; present when the endpoint loaded them. */
  spaceMembers?: SpaceMember[];
  hasPassword?: boolean;
  /**
   * Present (`true`) while the password was chosen by someone else (generated on first boot, LOCALESS_ADMIN_PASSWORD,
   * Add User): every App API route but `PUT /api/app/me/password` answers 403 until the user sets their own.
   */
  passwordChangeRequired?: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** `POST /api/app/users/:id/password-reset-link`: a one-time link that sets a new password, until `expiresAt`. */
export interface PasswordResetLink {
  url: string;
  expiresAt: Timestamp;
}

/** The shortest password a user may set. Request schemas: `user.zod.ts`, `auth.zod.ts`. */
export const PASSWORD_MIN_LENGTH = 6;

/** An email address, spaces around removed: the same check in the forms and on the server (zod's own pattern). */
export const EMAIL_PATTERN = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** A person's full name, titles and all; optional. */
export const USER_DISPLAY_NAME_MAX_LENGTH = 100;
export const USER_PHOTO_URL_MAX_LENGTH = 2048;

/** The fields Admin → Users may sort by (`name`: the display name). */
export const USER_SORT_FIELDS = ['email', 'name', 'role', 'createdAt', 'updatedAt'] as const;
export type UserSortField = (typeof USER_SORT_FIELDS)[number];

/**
 * The roles, highest first (`highestRole` relies on the order; what each may do: `roles.ts`,
 * docs/frontend-permissions.md). `User.role` applies in every space; `null` there: no access but to the spaces the user is
 * a member of.
 */
export const USER_ROLES = ['admin', 'space_admin', 'developer', 'editor', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** The roles a user may have in one space (`SpaceMember.role`): any but `admin`, which is about the installation. */
export const SPACE_ROLES = ['space_admin', 'developer', 'editor', 'viewer'] as const satisfies readonly UserRole[];
export type SpaceRole = (typeof SPACE_ROLES)[number];
