import { and, eq, isNull } from 'drizzle-orm';

import { passwordResetTokens } from '../../infra/database/schema.js';
import type { Transaction } from '../../infra/database/transaction.js';

/*
 * A password reset link ends with what it was for. Whoever changes a user's password or email, or disables them, deletes
 * the user's unused links in the same transaction (auth: a reset; users: the own profile, Admin → Users): a link sent to
 * an old address, or asked for before the owner secured the account, must not set a password afterwards. Used links
 * stay until the hourly cleanup, so they keep answering "invalid or has expired" like any other.
 */
export async function voidPasswordResetLinks(tx: Transaction, userId: string): Promise<void> {
  await tx.delete(passwordResetTokens).where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
}
