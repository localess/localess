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
  /** Absent: signed up or invited, no access yet. */
  role?: UserRole;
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

/** The fields Admin → Users may sort by (`name`: the display name). */
export const USER_SORT_FIELDS = ['email', 'name', 'role', 'createdAt', 'updatedAt'] as const;
export type UserSortField = (typeof USER_SORT_FIELDS)[number];

/**
 * A user's one role (what each may do: `roles.ts`, docs/frontend-permissions.md). No role (`null`): signed up or invited,
 * no access yet.
 */
export const USER_ROLES = ['admin', 'developer', 'editor', 'translator', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];
