import { asc } from 'drizzle-orm';

import { spaceMembers } from '../../infra/database/schema.js';
import type { SpaceMemberSelect } from '../entities/space-member.entity.js';
import type { UserEntity } from '../entities/user.entity.js';

/**
 * The relation a user is read with wherever the App API answers one (`with: USER_SIGN_IN`): whether they have a
 * credential (its key and whether the password must be changed: the hash is never read for an answer).
 */
export const USER_SIGN_IN = {
  credential: { columns: { userId: true as const, passwordChangeRequired: true as const } },
};

/** A user row read `with: USER_SIGN_IN`. */
export type UserWithSignIn = UserEntity & {
  credential: { userId: string; passwordChangeRequired: boolean } | null;
};

/** What Admin → Users reads of a user: how they sign in, and their roles in single spaces, each with its space. */
export const USER_ACCESS = { ...USER_SIGN_IN, spaceMembers: { orderBy: [asc(spaceMembers.spaceId)], with: { space: true as const } } };

/** A user row read `with: USER_ACCESS`. */
export type UserWithAccess = UserWithSignIn & { spaceMembers: SpaceMemberSelect[] };
