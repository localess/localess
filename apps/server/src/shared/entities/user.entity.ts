import type { users } from '../../infra/database/schema.js';
import type { PasswordResetTokenSelect } from './password-reset-token.entity.js';
import type { SessionSelect } from './session.entity.js';
import type { SpaceMemberSelect } from './space-member.entity.js';
import type { TaskSelect } from './task.entity.js';
import type { TemporaryTokenSelect } from './temporary-token.entity.js';
import type { TokenSelect } from './token.entity.js';
import type { UserCredentialSelect } from './user-credential.entity.js';

/** A user: the signed-in user on every request (`CurrentUser`), Admin → Users, the own profile. A `users` row. */
export type UserEntity = typeof users.$inferSelect;
/** A `users` row to insert (defaults left out). */
export type UserInsertEntity = typeof users.$inferInsert;

/** The row with its relations (`infra/database/relations.ts`), each present when the query asked for it (`with`). */
export type UserSelect = UserEntity & {
  credential?: UserCredentialSelect | null;
  sessions?: SessionSelect[] | null;
  passwordResetTokens?: PasswordResetTokenSelect[] | null;
  spaceMembers?: SpaceMemberSelect[] | null;
  tasks?: TaskSelect[] | null;
  tokens?: TokenSelect[] | null;
  temporaryTokens?: TemporaryTokenSelect[] | null;
};
