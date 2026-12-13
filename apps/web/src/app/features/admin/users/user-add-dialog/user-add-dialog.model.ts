import { UserRole } from '@localess/shared';

/** The dialog takes no context: adding a user starts from a blank form. */
export interface UserAddDialogResult {
  displayName?: string;
  email: string;
  /** Left out: the user signs in with Google or Microsoft. */
  password?: string;
  /** With a password: the user must choose their own at first sign-in (default on: the admin knows this one). */
  passwordChangeRequired?: boolean;
  /** `null`: no access yet. */
  role: UserRole | null;
}
