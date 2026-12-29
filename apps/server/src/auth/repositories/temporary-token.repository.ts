import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, lte } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { temporaryTokens } from '../../infra/database/schema.js';
import { type Transaction, transaction } from '../../infra/database/transaction.js';
import type { TemporaryTokenEntity, TemporaryTokenInsertEntity } from '../../shared/entities/temporary-token.entity.js';
import type { UserEntity } from '../../shared/entities/user.entity.js';

/** The token with what decides whether its user may still read drafts. */
export type TemporaryTokenWithUser = TemporaryTokenEntity & { user: Pick<UserEntity, 'id' | 'role' | 'disabled'> };

/** The tokens of the links the app opens into the CDN API, stored by hash. Nobody lists them, so they publish no events. */
@Injectable()
export class TemporaryTokenRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  create(values: TemporaryTokenInsertEntity, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      await t.insert(temporaryTokens).values(values);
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
