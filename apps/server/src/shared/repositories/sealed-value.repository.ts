import { Inject, Injectable } from '@nestjs/common';
import { eq, isNotNull, or, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { integrationSettings, keepUpdatedAt, webhooks } from '../../infra/database/schema.js';
import type { Transaction } from '../../infra/database/transaction.js';
import { sealedKeyId, type SecretBox } from '../../infra/secrets/secret-box.js';
import { webhookHeaderAad, webhookSecretAad } from '../utils/webhook-secrets.js';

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
 * Every value sealed with the `SecretBox`, across tables (integration keys; webhook secrets and header values): what a key rotation moves (`reseal`: at boot with previous keys,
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

  /** Locked (`for update`) in the reseal's transaction, always in the same order: two instances never deadlock. */
  private async stored(db: Database | Transaction, lock: boolean): Promise<StoredSealedValue[]> {
    const integrations = db.select({ id: integrationSettings.id, secrets: integrationSettings.secrets }).from(integrationSettings);
    const hooks = db
      .select({ id: webhooks.id, secret: webhooks.secret, headers: webhooks.headers })
      .from(webhooks)
      .where(or(isNotNull(webhooks.secret), isNotNull(webhooks.headers)));
    const integrationRows = lock ? await integrations.orderBy(integrationSettings.id).for('update') : await integrations;
    const webhookRows = lock ? await hooks.orderBy(webhooks.id).for('update') : await hooks;
    return [
      ...integrationRows.map(row => ({
        label: `integration ${row.id}`,
        sealed: row.secrets,
        aad: row.id,
        replace: async (tx: Transaction, sealed: string) => {
          await tx
            .update(integrationSettings)
            .set({ secrets: sealed, ...keepUpdatedAt(integrationSettings) })
            .where(eq(integrationSettings.id, row.id));
        },
      })),
      ...webhookRows.flatMap(row => [
        ...(row.secret
          ? [
              {
                label: `webhook ${row.id} signing secret`,
                sealed: row.secret,
                aad: webhookSecretAad(row.id),
                replace: async (tx: Transaction, sealed: string) => {
                  await tx
                    .update(webhooks)
                    .set({ secret: sealed, ...keepUpdatedAt(webhooks) })
                    .where(eq(webhooks.id, row.id));
                },
              },
            ]
          : []),
        ...Object.entries(row.headers ?? {}).map(([name, sealed]) => ({
          label: `webhook ${row.id} header ${name}`,
          sealed,
          aad: webhookHeaderAad(row.id, name),
          // That header's value alone: the row's other headers may be moved in the same transaction.
          replace: async (tx: Transaction, resealed: string) => {
            await tx
              .update(webhooks)
              .set({
                headers: sql`jsonb_set(${webhooks.headers}, ARRAY[${name}]::text[], to_jsonb(${resealed}::text))`,
                ...keepUpdatedAt(webhooks),
              })
              .where(eq(webhooks.id, row.id));
          },
        })),
      ]),
    ];
  }
}
