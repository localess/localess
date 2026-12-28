import { SpaceRole, UserRole } from '@localess/shared';

export interface MemberDialogContext {
  spaceId: string;
  /** Left out: someone is added, by their email. */
  member?: {
    userId: string;
    email: string;
    globalRole?: UserRole;
    /** The role they have in the space; without one, saving gives them one. */
    spaceRole?: SpaceRole;
  };
}

/** `true` once the server has saved it: the dialog sends the request itself, to show what it answers under the email. */
export type MemberDialogResult = true;
