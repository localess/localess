import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, like, lt, or, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { assets, keepUpdatedAt } from '../../../infra/database/schema.js';
import { type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { moveContentVersions } from '../../../shared/data-rules/content-snapshots.js';
import type { AssetEntity } from '../../../shared/entities/asset.entity.js';

/** Where a run is: the last asset it saw, in the order of `next`. */
export type AssetCursor = Pick<AssetEntity, 'metadataTries' | 'spaceId' | 'id'>;

/** The images and videos whose metadata an older version read, and what the refresh writes to them. */
@Injectable()
export class AssetMetadataRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /**
   * The next image or video after `after` with a stored file that no extraction, or one older than `version`, has read,
   * handed to `work`: those never tried first, so files that fail do not hold up the others. What it answers is written with
   * `version`; `undefined` leaves the asset for a later run. One asset at a
   * time over all instances: `undefined` while another one holds the lock, and when nothing is left. The row itself is not locked
   * while `work` runs (a large file takes minutes), so people can edit the asset meanwhile.
   */
  next(
    version: number,
    after: AssetCursor | undefined,
    work: (asset: AssetEntity) => Promise<Record<string, unknown> | null | undefined>,
  ): Promise<AssetEntity | undefined> {
    return this.db.transaction(async tx => {
      const { rows } = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext('asset-metadata'), 0) as locked`,
      );
      if (!rows[0].locked) return undefined;
      const [asset] = await tx
        .select()
        .from(assets)
        .where(
          and(
            after
              ? sql`(${assets.metadataTries}, ${assets.spaceId}, ${assets.id}) > (${after.metadataTries}::int, ${after.spaceId}::uuid, ${after.id}::uuid)`
              : undefined,
            eq(assets.kind, 'file'),
            isNotNull(assets.md5),
            or(like(assets.type, 'image/%'), like(assets.type, 'video/%')),
            or(isNull(assets.metadataVersion), lt(assets.metadataVersion, version)),
          ),
        )
        .orderBy(asc(assets.metadataTries), asc(assets.spaceId), asc(assets.id))
        .limit(1);
      if (!asset) return undefined;
      const metadata = await work(asset);
      if (metadata !== undefined) {
        await tx
          .update(assets)
          .set({ metadata, metadataVersion: version, metadataTries: 0, ...keepUpdatedAt(assets) })
          .where(and(eq(assets.spaceId, asset.spaceId), eq(assets.id, asset.id)));
        if (!isDeepStrictEqual(metadata, asset.metadata)) await moveContentVersions(tx, asset.spaceId, { published: true });
      }
      return asset;
    });
  }

  /**
   * Counts a try before it begins, in a transaction of its own: a file that takes the server down with it (a copy that does not
   * fit into memory) has been tried too.
   */
  async addTry(asset: AssetEntity): Promise<void> {
    await this.db
      .update(assets)
      .set({ metadataTries: asset.metadataTries + 1, ...keepUpdatedAt(assets) })
      .where(and(eq(assets.spaceId, asset.spaceId), eq(assets.id, asset.id)));
  }

  /** The metadata of some of the space's assets changed: open screens read them again. */
  refreshed(spaceId: string, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      await this.eventService.publish({ spaceId, entity: 'assets', op: 'updated' }, t);
    });
  }
}
