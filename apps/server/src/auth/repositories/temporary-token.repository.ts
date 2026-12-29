import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, lte } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { temporaryTokens, users } from '../../infra/database/schema.js';
import { type Transaction, transaction } from '../../infra/database/transaction.js';
import type { TemporaryTokenEntity, TemporaryTokenInsertEntity } from '../../shared/entities/temporary-token.entity.js';
import type { UserEntity } from '../../shared/entities/user.entity.js';

/** The token with what decides whether its user may still read drafts. */
export type TemporaryTokenWithUser = TemporaryTokenEntity & { user: Pick<UserEntity, 'id' | 'role' | 'disabled'> };

/** The tokens of the links the app opens into the CDN API. Nobody lists them, so they publish no events. */
@Injectable()
export class TemporaryTokenRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * The user's token in the space that expires after `reusableAfter`, else `values` as a new one. The user is locked, so two
   * links opened at once get the same.
   */
  findOrCreate(values: TemporaryTokenInsertEntity, reusableAfter: Date, tx?: Transaction): Promise<TemporaryTokenEntity> {
    return transaction(this.db, tx, async t => {
      const { spaceId, userId } = values;
      await t.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
      const current = await t.query.temporaryTokens.findFirst({
        where: and(eq(temporaryTokens.spaceId, spaceId), eq(temporaryTokens.userId, userId), gt(temporaryTokens.expiresAt, reusableAfter)),
        orderBy: desc(temporaryTokens.expiresAt),
      });
      if (current) return current;
      const [created] = await t.insert(temporaryTokens).values(values).returning();
      return created;
    });
  }

  /** The token of this space with this hash, not expired at `now`, and whose it is. */
  findActive(spaceId: string, tokenHash: string, now: Date): Promise<TemporaryTokenWithUser | undefined> {
    return this.db.query.temporaryTokens.findFirst({
      where: and(eq(temporaryTokens.spaceId, spaceId), eq(temporaryTokens.tokenHash, tokenHash), gt(temporaryTokens.expiresAt, now)),
      with: { user: { columns: { id: true, role: true, disabled: true } } },
    });
  }

  deleteExpiredBefore(now: Date, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      await t.delete(temporaryTokens).where(lte(temporaryTokens.expiresAt, now));
    });
  }
}
