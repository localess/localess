import { User, UserUpdate } from '@localess/shared';

/** The user as listed: with their space roles, each with its space. */
export type UserDialogContext = Pick<User, 'email' | 'displayName' | 'role' | 'spaceMembers'>;

/** `spaceMembers` only when they changed: left out, the server keeps those the user has by then. */
export type UserDialogResult = UserUpdate;
