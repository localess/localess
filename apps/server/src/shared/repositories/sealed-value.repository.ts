import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { integrationSettings, keepUpdatedAt } from '../../infra/database/schema.js';
import type { Transaction } from '../../infra/database/transaction.js';
import { sealedKeyId, type SecretBox } from '../../infra/secrets/secret-box.js';

/** A value sealed with the `SecretBox`, wherever it is stored. */
export interface SealedValue {
  /** For the operator: which value, never the value. */
  label: string;
  sealed: string;
  /** The associated data it was sealed with. */
  aad: string;
}

interface StoredSealedValue extends SealedValue {
  /** Stores the value sealed again (inside the reseal's transaction); `updated_at` stays: nobody edited it. */
  replace(tx: Transaction, sealed: string): Promise<void>;
}

export interface ResealResult {
  /** Moved to the current key. */
  moved: number;
  /** Already sealed with it. */
  current: number;
  /** Labels of the values no key of this server opens: left as they are. */
  unreadable: string[];
}

/**
 * Every value sealed with the `SecretBox`, across tables: what a key rotation moves (`reseal`: at boot with previous keys,
 * `localess secret:reseal`) and `localess check` counts. A new kind of sealed value is added here.
 */
@Injectable()
export class SealedValueRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findAll(): Promise<SealedValue[]> {
    return (await this.stored(this.db, false)).map(({ label, sealed, aad }) => ({ label, sealed, aad }));
  }

  /**
   * Seals every value not on the box's current key again with it, in one transaction, the rows locked: an instance
   * booting at the same time waits, then finds them on the current key. Idempotent.
   */
  reseal(box: SecretBox): Promise<ResealResult> {
    return this.db.transaction(async tx => {
      const result: ResealResult = { moved: 0, current: 0, unreadable: [] };
      for (const value of await this.stored(tx, true)) {
        if (sealedKeyId(value.sealed) === box.currentKeyId) {
          result.current++;
          continue;
        }
        let plain: string;
        try {
          plain = box.open(value.sealed, value.aad);
        } catch {
          result.unreadable.push(value.label);
          continue;
        }
        await value.replace(tx, box.seal(plain, value.aad));
        result.moved++;
      }
      return result;
    });
  }

  private async stored(db: Database | Transaction, lock: boolean): Promise<StoredSealedValue[]> {
    const query = db.select({ id: integrationSettings.id, secrets: integrationSettings.secrets }).from(integrationSettings);
    const rows = lock ? await query.for('update') : await query;
    return rows.map(row => ({
      label: `integration ${row.id}`,
      sealed: row.secrets,
      aad: row.id,
      replace: async (tx: Transaction, sealed: string) => {
        await tx
          .update(integrationSettings)
          .set({ secrets: sealed, ...keepUpdatedAt(integrationSettings) })
          .where(eq(integrationSettings.id, row.id));
      },
    }));
  }
}
