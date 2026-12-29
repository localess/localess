import { Inject, Injectable } from '@nestjs/common';
import { and, eq, like, or } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { assets } from '../../../infra/database/schema.js';
import { type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import type { AssetEntity } from '../../../shared/entities/asset.entity.js';

/** The `assets` rows the metadata refresh reads and updates. */
@Injectable()
export class AssetTransferRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /** The images and videos of the space: the only files with metadata. */
  findMediaFiles(spaceId: string): Promise<AssetEntity[]> {
    return this.db.query.assets.findMany({
      where: and(eq(assets.spaceId, spaceId), eq(assets.kind, 'file'), or(like(assets.type, 'image/%'), like(assets.type, 'video/%'))),
    });
  }

  /** A file's regenerated metadata, and its alt when one was read. */
  updateMetadata(
    spaceId: string,
    id: string,
    values: { metadata: Record<string, unknown>; alt?: string },
    tx?: Transaction,
  ): Promise<void> {
    return transaction(this.db, tx, async t => {
      await t
        .update(assets)
        .set({ metadata: values.metadata, ...(values.alt ? { alt: values.alt } : {}) })
        .where(and(eq(assets.spaceId, spaceId), eq(assets.id, id)));
    });
  }

  /** After a metadata refresh: the UI refetches. */
  metadataRefreshed(spaceId: string, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      await this.eventService.publish({ spaceId, entity: 'assets', op: 'updated' }, t);
    });
  }
}
