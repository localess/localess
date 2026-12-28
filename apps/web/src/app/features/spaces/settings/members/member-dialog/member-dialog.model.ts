import { SpaceRole, UserRole } from '@localess/shared';

export interface MemberDialogContext {
  spaceId: string;
  /** Left out: someone is added, by their email. */
  member?: {
    userId: string;
    email: string;
    displayName?: string;
    /** It is the signed-in user. */
    own?: boolean;
    globalRole?: UserRole;
    /** The role they have in the space; without one, saving gives them one. */
    spaceRole?: SpaceRole;
  };
}

/** Once the server has saved it: the dialog sends the request itself, to show what it answers under the email. */
export interface MemberDialogResult {
  /** They are no Space Admin here any more, and may still know tokens. */
  tokensToCheck: boolean;
}
