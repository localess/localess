import { z } from 'zod';

import { isHttpUrl } from '../http-url.js';
import { zPageable, zSearch } from './page.zod.js';
import {
  EMAIL_PATTERN,
  PASSWORD_MIN_LENGTH,
  SPACE_ROLES,
  USER_DISPLAY_NAME_MAX_LENGTH,
  USER_PHOTO_URL_MAX_LENGTH,
  USER_ROLES,
  USER_SORT_FIELDS,
} from './user.model.js';

// App API requests of Admin → Users and of the own profile (`/api/app/me`).

/** An email address, trimmed first (zod 4's `z.email()` checks the format, not trimmed text). */
export const zEmail = z
  .string()
  .trim()
  .pipe(z.email({ pattern: EMAIL_PATTERN }));

const zDisplayName = z.string().trim().max(USER_DISPLAY_NAME_MAX_LENGTH);

/** A user's role in every space; `null`: none, only the spaces of `spaceMembers`. */
const zRole = z.enum(USER_ROLES).nullable();

/** The user's roles in single spaces, each space once. */
const zSpaceMembers = z
  .array(z.strictObject({ spaceId: z.uuid(), role: z.enum(SPACE_ROLES) }))
  .refine(members => new Set(members.map(it => it.spaceId.toLowerCase())).size === members.length, 'A space is named twice');

/**
 * `POST /api/app/users`: no role given and no `spaceMembers`, no access yet. No `password`: the user sets one with a password reset link.
 * `passwordChangeRequired` left out: the user must choose their own password at first sign-in. Strict: an old client's
 * `permissions` is a 400, not dropped.
 */
export const zUserAdd = z.strictObject({
  email: zEmail,
  password: z.string().min(PASSWORD_MIN_LENGTH).optional(),
  passwordChangeRequired: z.boolean().optional(),
  displayName: zDisplayName.optional(),
  role: zRole.optional(),
  spaceMembers: zSpaceMembers.optional(),
});
export type UserAdd = z.infer<typeof zUserAdd>;

/** `PATCH /api/app/users/:id`: the role in every space; `spaceMembers` replaces the whole list, left out it is kept. */
export const zUserUpdate = z.strictObject({ role: zRole, spaceMembers: zSpaceMembers.optional() });
export type UserUpdate = z.infer<typeof zUserUpdate>;

/** `PATCH /api/app/users/:id/status`. */
export const zUserStatusUpdate = z.strictObject({ disabled: z.boolean() });
export type UserStatusUpdate = z.infer<typeof zUserStatusUpdate>;

/** `GET /api/app/users`: one page, `?search=` (email or display name), `?active=active|inactive`. */
export const zUserPageable = zPageable(USER_SORT_FIELDS, 'email').extend({
  search: zSearch,
  active: z.enum(['active', 'inactive']).optional(),
});
export type UserPageable = z.infer<typeof zUserPageable>;

/** `PATCH /api/app/me`: a field left out is kept; `''` or `null` clears it. The avatar is an http(s) URL. */
export const zMeUpdate = z.strictObject({
  displayName: zDisplayName.nullish(),
  photoUrl: z
    .string()
    .trim()
    .max(USER_PHOTO_URL_MAX_LENGTH)
    .refine(value => value === '' || isHttpUrl(value), 'The avatar is an http(s) URL')
    .nullish(),
});
export type MeUpdate = z.infer<typeof zMeUpdate>;

/** `PUT /api/app/me/email`. */
export const zMeEmailUpdate = z.strictObject({
  email: zEmail,
  currentPassword: z.string().min(1),
});
export type MeEmailUpdate = z.infer<typeof zMeEmailUpdate>;

/** `PUT /api/app/me/password`. */
export const zMePasswordUpdate = z.strictObject({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH),
});
export type MePasswordUpdate = z.infer<typeof zMePasswordUpdate>;
