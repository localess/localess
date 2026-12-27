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
