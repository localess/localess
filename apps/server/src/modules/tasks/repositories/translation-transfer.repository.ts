import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { newUuid } from '../../../infra/database/id.js';
import { translations } from '../../../infra/database/schema.js';
import { type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { dropTranslationDrafts } from '../../../shared/data-rules/translation-drafts.js';
import type { TranslationEntity } from '../../../shared/entities/translation.entity.js';

/** One key of an import: its value set on an existing translation, or a new STRING translation. */
export interface TranslationLocaleWrite {
  op: 'update' | 'insert';
  key: string;
  value: string;
}

/**
 * The `translations` rows the translation import and Translate Locale read and write. A task that writes anything drops the space's translation drafts (translation-drafts.ts) in its transaction.
 */
@Injectable()
export class TranslationTransferRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /** Every translation of the space, by key in byte order. */
  findAll(spaceId: string): Promise<TranslationEntity[]> {
    return this.db.query.translations.findMany({
      where: eq(translations.spaceId, spaceId),
      orderBy: [asc(sql`${translations.key} collate "C"`)],
    });
  }

  /** Writes an import in one transaction, in the file's order. Answers the number of keys written. */
  applyImport(spaceId: string, locale: string, writes: TranslationLocaleWrite[], tx?: Transaction): Promise<number> {
    return transaction(this.db, tx, async t => {
      for (const write of writes) {
        if (write.op === 'update') {
          await t
            .update(translations)
            .set({
              locales: sql`jsonb_set(${translations.locales}, ${`{${locale}}`}::text[], ${JSON.stringify(write.value)}::jsonb)`,
            })
            .where(and(eq(translations.spaceId, spaceId), eq(translations.key, write.key)));
        } else {
          await t.insert(translations).values({ id: newUuid(), spaceId, key: write.key, locales: { [locale]: write.value } });
        }
      }
      if (writes.length) await this.changed(t, spaceId);
      return writes.length;
    });
  }

  /**
   * One locale's values of existing translations (by row id), in one transaction. `onlyEmpty`: a row whose value in
   * `locale` was filled meanwhile keeps it.
   */
  updateLocaleValues(
    spaceId: string,
    locale: string,
    values: { id: string; value: string }[],
    onlyEmpty: boolean,
    tx?: Transaction,
  ): Promise<void> {
    return transaction(this.db, tx, async t => {
      for (const { id, value } of values) {
        await t
          .update(translations)
          .set({ locales: sql`jsonb_set(${translations.locales}, ${`{${locale}}`}::text[], ${JSON.stringify(value)}::jsonb)` })
          .where(
            and(
              eq(translations.spaceId, spaceId),
              eq(translations.id, id),
              onlyEmpty ? sql`coalesce(${translations.locales} ->> ${locale}, '') = ''` : undefined,
            ),
          );
      }
      if (values.length) await this.changed(t, spaceId);
    });
  }

  /** After a write: the drafts dropped and a `translations` change event, in the same transaction. */
  private async changed(t: Transaction, spaceId: string): Promise<void> {
    await dropTranslationDrafts(t, spaceId);
    await this.eventService.publish({ spaceId, entity: 'translations', op: 'updated' }, t);
  }
}
