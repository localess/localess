import { ASSET_FILE_TYPE_MIME, type AssetPageable, type AssetUsage, type ContentData, isAssetInUse, shownAssets } from '@localess/shared';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, isNull, like, or, SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { isUuid, newUuid } from '../../../infra/database/id.js';
import { assets, contents, contentSnapshots, schemas as schemaTable } from '../../../infra/database/schema.js';
import { type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { lockContents, moveContentVersions } from '../../../shared/data-rules/content-snapshots.js';
import { guardUpload, releaseUploadGuards, scheduleAssetFilesDeletion } from '../../../shared/data-rules/storage-deletions.js';
import type { AssetEntity } from '../../../shared/entities/asset.entity.js';
import { assetSubtree, isAssetUnderOrSelf } from '../../../shared/queries/asset-tree.query.js';
import { firstByPath, folderPaths } from '../../../shared/queries/content-tree.query.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { schemasByName } from '../../../shared/transformers/schema.transformer.js';
import { containsPattern, escapeLike, offsetOf } from '../../../shared/utils/paging.js';
import { assetErrors, inUseMessage } from '../utils/asset-errors.js';

/** A stored file's row: the id its storage key was written under, and what was read from the upload. */
export interface NewAssetFile {
  id: string;
  name: string;
  /** Its name in storage (`shared/utils/asset-files.ts`). */
  originalName: string;
  extension: string;
  type: string;
  size: number;
  md5: string;
  parentId: string | null;
  alt: string | null;
  source: string | null;
  metadata: Record<string, unknown> | null;
  /** The extraction that read it (`ASSET_METADATA_VERSION`); null: not read. */
  metadataVersion: number | null;
}

type PlacedDocument = { id: string; name: string; parentId: string | null; slug: string };

/** Documents read at a time when their data is walked: all of it is loaded. */
const DOCUMENT_PAGE = 100;
/** What may name an asset in a document's JSON: the `uri` of a value, or an address (`…/assets/<id>`) in a text. */
const ASSET_KEYS = '(?:"uri"\\s*:\\s*"|/assets/)([A-Za-z0-9_-]+)';

/** A UUID is the same in capitals, and so are the addresses it is served at; a Firestore id is not. */
const assetKey = (key: string): string => (isUuid(key) ? key.toLowerCase() : key);
/** Whether what `ASSET_KEYS` found (`named.key`) is one of `keys` (`assetKey`). */
const namesOneOf = (keys: string[]): SQL =>
  sql`(named.key[1] = any(${sql.param(keys)}::text[]) or lower(named.key[1]) = any(${sql.param(keys.filter(isUuid))}::text[]))`;

interface WriteResult<T> {
  result: T;
  changed: { id: string; op: 'created' | 'updated' | 'deleted' }[];
  /** Whether a file documents can already show changed or went: their `cv` moves (a new one is in none yet). */
  delivered?: boolean;
}

/**
 * The `assets` rows of a space. The tree is linked by `parent_id`: the foreign key keeps every child with its parent
 * (a delete cascades to the subtree, whose stored files are queued first), so a move changes one row. Every write, in
 * one transaction: the space's assets lock (first, so the writes of a space run one at a time and never deadlock on row
 * locks), the change and an `assets` change event per changed row. The service checks the space, the asset and the
 * parent first; a write checks the parent again under the lock and throws the service's message (`assetErrors`) when
 * another write changed it since. A write on an asset that went meanwhile changes nothing: the service's read after it
 * answers 404.
 */
@Injectable()
export class AssetRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
    private readonly spaceLookupRepository: SpaceLookupRepository,
  ) {}

  /** One page: folders first, then the sort (the name case-insensitive by default), then the id. */
  findAll(spaceId: string, query: AssetPageable): Promise<AssetEntity[]> {
    const order = query.direction === 'desc' ? desc : asc;
    const column = {
      name: sql`lower(${assets.name})`,
      size: assets.size,
      type: assets.type,
      createdAt: assets.createdAt,
      updatedAt: assets.updatedAt,
    }[query.sort];
    return this.db.query.assets.findMany({
      where: this.where(spaceId, query),
      // Folders have no size nor type: by name among themselves.
      orderBy: [desc(assets.kind), order(column), asc(sql`lower(${assets.name})`), asc(assets.id)],
      limit: query.size,
      offset: offsetOf(query),
    });
  }

  /** How many assets match the query's folder, kind, file type and search. */
  findAllCount(spaceId: string, query: AssetPageable): Promise<number> {
    return this.db.$count(assets, this.where(spaceId, query));
  }

  count(spaceId: string, kind?: 'folder' | 'file'): Promise<number> {
    return this.db.$count(assets, kind ? and(eq(assets.spaceId, spaceId), eq(assets.kind, kind)) : eq(assets.spaceId, spaceId));
  }

  findOne(spaceId: string, id: string): Promise<AssetEntity | undefined> {
    return this.find(this.db, spaceId, id);
  }

  /** The UUID of the asset imported from Firebase with the Firestore id `legacyId`. */
  async findIdByLegacyId(spaceId: string, legacyId: string): Promise<string | undefined> {
    const row = await this.db.query.assets.findFirst({
      columns: { id: true },
      where: and(eq(assets.spaceId, spaceId), eq(assets.legacyId, legacyId)),
    });
    return row?.id;
  }

  /** Every folder of the space, by name: the editor's folder map. */
  findFolders(spaceId: string): Promise<Pick<AssetEntity, 'id' | 'parentId' | 'name'>[]> {
    return this.db.query.assets.findMany({
      columns: { id: true, parentId: true, name: true },
      where: and(eq(assets.spaceId, spaceId), eq(assets.kind, 'folder')),
      orderBy: asc(assets.name),
    });
  }

  /** Every file of the space, by name: only what the light list holds (what an Asset field shows). */
  findFiles(spaceId: string): Promise<Pick<AssetEntity, 'id' | 'parentId' | 'name' | 'extension' | 'type' | 'size' | 'metadata'>[]> {
    return this.db.query.assets.findMany({
      columns: { id: true, parentId: true, name: true, extension: true, type: true, size: true, metadata: true },
      where: and(eq(assets.spaceId, spaceId), eq(assets.kind, 'file')),
      orderBy: [asc(sql`lower(${assets.name})`), asc(assets.id)],
    });
  }

  /** Whether `parentId` is null (the root) or a folder of the space. */
  async isFolder(spaceId: string, parentId: string | null): Promise<boolean> {
    if (!parentId) return true;
    const row = await this.find(this.db, spaceId, parentId);
    return row?.kind === 'folder';
  }

  /** The new folder's id. The parent is locked (shared): a delete or move of it waits for the insert. */
  async createFolder(spaceId: string, parentId: string | null, name: string, tx?: Transaction): Promise<string> {
    const id = newUuid();
    await this.write(spaceId, tx, async t => {
      if (parentId && !(await this.lockFolder(t, spaceId, parentId))) throw new BadRequestException(assetErrors.noFolder);
      await t.insert(assets).values({ id, spaceId, kind: 'folder', name, parentId });
      return { result: undefined, changed: [{ id, op: 'created' }] };
    });
    return id;
  }

  /** Before an upload stores a new asset's file: queued for deletion in an hour unless its row is created. */
  async guardUpload(spaceId: string, id: string): Promise<void> {
    await guardUpload(this.db, spaceId, id);
  }

  /** After an upload cleaned up its own file: its guard is no longer needed. */
  async releaseUploadGuard(spaceId: string, id: string): Promise<void> {
    await releaseUploadGuards(this.db, spaceId, [id]);
  }

  /**
   * The row of a file already in storage, releasing its guard. Throws when its folder went since the upload checked it
   * (the file is then the caller's to remove).
   */
  async createFile(spaceId: string, values: NewAssetFile, tx?: Transaction): Promise<string> {
    await this.write(spaceId, tx, async t => {
      if (values.parentId && !(await this.lockFolder(t, spaceId, values.parentId))) throw new BadRequestException(assetErrors.noFolder);
      await t.insert(assets).values({ ...values, spaceId, kind: 'file' });
      await releaseUploadGuards(t, spaceId, [values.id]);
      return { result: undefined, changed: [{ id: values.id, op: 'created' }] };
    });
    return values.id;
  }

  /**
   * The stored file of a file asset that had none (imported from Firebase without it), set once: answers `set`, `gone`
   * when the asset went meanwhile, or `hasFile` when it is not a file or already has one (another upload filled it).
   */
  setMissingFile(
    spaceId: string,
    id: string,
    values: Pick<NewAssetFile, 'originalName' | 'extension' | 'type' | 'size' | 'md5' | 'alt' | 'metadata' | 'metadataVersion'>,
    tx?: Transaction,
  ): Promise<'set' | 'gone' | 'hasFile'> {
    return this.write(spaceId, tx, async t => {
      const current = await this.find(t, spaceId, id);
      if (!current) return { result: 'gone' as const, changed: [] };
      if (current.kind !== 'file' || current.md5) return { result: 'hasFile' as const, changed: [] };
      await t.update(assets).set(values).where(this.byId(spaceId, id));
      return { result: 'set' as const, changed: [{ id, op: 'updated' as const }], delivered: true };
    }).then(it => it ?? 'gone');
  }

  /**
   * Name for folders; name and alt for files (empty alt removes it); `parentId` moves it (null: the root), a folder with
   * everything under it: one row. The target is locked (shared) and a folder is not moved under itself.
   */
  update(spaceId: string, id: string, values: { name?: string; alt?: string; parentId?: string | null }, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      const current = await this.find(t, spaceId, id);
      if (!current) return undefined;
      if (current.kind !== 'file' && values.alt !== undefined) throw new BadRequestException(assetErrors.altOnFolder);
      const { parentId } = values;
      if (parentId !== undefined) {
        if (parentId && !(await this.lockFolder(t, spaceId, parentId))) throw new BadRequestException(assetErrors.noFolder);
        if (current.kind === 'folder' && (await isAssetUnderOrSelf(t, spaceId, id, parentId))) {
          throw new BadRequestException(assetErrors.intoItself);
        }
      }
      await t
        .update(assets)
        .set({
          name: values.name ?? current.name,
          ...(current.kind === 'file' && values.alt !== undefined ? { alt: values.alt || null } : {}),
          ...(parentId !== undefined ? { parentId } : {}),
        })
        .where(this.byId(spaceId, id));
      return { result: undefined, changed: [{ id, op: 'updated' }], delivered: current.kind === 'file' };
    });
  }

  /**
   * Deletes a file, or a folder with every row under it, queueing their stored files for deletion. Answers the deleted
   * rows; none when the asset went meanwhile. 409 when a document uses one of them (`findUsage`), read under the contents
   * lock: no save or publish brings one into use meanwhile.
   */
  async delete(spaceId: string, id: string, tx?: Transaction): Promise<{ id: string; kind: string }[]> {
    const deleted = await this.write(spaceId, tx, async t => {
      const current = await this.find(t, spaceId, id);
      if (!current) return undefined;
      await lockContents(t, spaceId);
      const usage = await this.findUsage(spaceId, id, t);
      if (isAssetInUse(usage)) throw new ConflictException(inUseMessage(current, usage));
      // The subtree before the rows go (the foreign key cascades): its files are queued, its rows are the events.
      const rows = await assetSubtree(t, spaceId, id);
      await t.delete(assets).where(this.byId(spaceId, id));
      // Their stored files go through the queue: the sweeper deletes them after the commit.
      await scheduleAssetFilesDeletion(
        t,
        spaceId,
        rows.filter(it => it.kind === 'file').map(it => it.id),
      );
      return {
        result: rows,
        changed: rows.map(it => ({ id: it.id, op: 'deleted' as const })),
        delivered: rows.some(it => it.kind === 'file'),
      };
    });
    return deleted ?? [];
  }

  /**
   * Runs `work` in the write's transaction (or the caller's) after the space's assets lock; then queues the change
   * events. When `work` finds no asset it answers `undefined` and nothing changes.
   */
  private write<T>(
    spaceId: string,
    tx: Transaction | undefined,
    work: (tx: Transaction) => Promise<WriteResult<T> | undefined>,
  ): Promise<T | undefined> {
    return transaction(this.db, tx, async t => {
      // First, before any row lock: the writes of a space take it in the same order, so they never deadlock.
      await t.execute(sql`select pg_advisory_xact_lock(hashtext('assets'), hashtext(${spaceId}))`);
      const outcome = await work(t);
      if (!outcome) return undefined;
      if (outcome.delivered) await moveContentVersions(t, spaceId, { published: true });
      for (const it of outcome.changed) await this.eventService.publish({ spaceId, entity: 'assets', ...it }, t);
      return outcome.result;
    });
  }

  /**
   * Where file `id`, or any file under folder `id`, is in use: in a document's draft, where the editor shows it in one of
   * the space's locales, or in what is published of it. Read from the data itself, the source of truth (not the
   * `assets` array the editor sends).
   */
  async findUsage(spaceId: string, id: string, tx?: Transaction): Promise<AssetUsage> {
    const executor = tx ?? this.db;
    const files = await this.filesWithin(executor, spaceId, id);
    // An imported document may name a file by its Firestore id.
    const byKey = new Map(files.flatMap(it => [it.id, ...(it.legacyId ? [it.legacyId] : [])].map(key => [key, it] as const)));
    const uses = new Map<string, { document: PlacedDocument; files: Set<string>; publishedOnly?: true }>();
    if (byKey.size) {
      // Read here, under the delete's locks: a locale added since shows translations that were hidden.
      const locales = ((await this.spaceLookupRepository.findOne(spaceId, tx))?.spaceLocales ?? []).map(it => it.localeId);
      const keys = [...byKey.keys()];
      const schemas = schemasByName(await executor.query.schemas.findMany({ where: eq(schemaTable.spaceId, spaceId) }));
      for await (const { data, ...document } of this.draftsNaming(executor, spaceId, keys)) {
        const used = [...shownAssets(data, schemas, locales)].flatMap(key => byKey.get(assetKey(key))?.id ?? []);
        if (used.length) uses.set(document.id, { document, files: new Set(used) });
      }
      for (const { key, ...document } of await this.publishedNaming(executor, spaceId, keys)) {
        const use = uses.get(document.id) ?? { document, files: new Set<string>(), publishedOnly: true as const };
        uses.set(document.id, use);
        use.files.add(byKey.get(assetKey(key))!.id);
      }
    }
    const documents = [...uses.values()];
    const counts = new Map<string, number>();
    for (const use of documents) for (const file of use.files) counts.set(file, (counts.get(file) ?? 0) + 1);
    const placed = documents.map(it => ({ ...it.document, publishedOnly: it.publishedOnly }));
    return {
      documents: {
        count: documents.length,
        first: firstByPath(placed, documents.length ? await folderPaths(executor, spaceId) : new Map<string, string>()).map(it => ({
          name: it.name,
          fullSlug: it.fullSlug,
          ...(it.publishedOnly ? { publishedOnly: true as const } : {}),
        })),
      },
      files: {
        count: counts.size,
        first: files
          .filter(it => counts.has(it.id))
          .slice(0, 5)
          .map(it => ({
            name: it.name,
            extension: it.extension ?? '',
            ...(it.parentId ? { parentId: it.parentId } : {}),
            documents: counts.get(it.id)!,
          })),
      },
    };
  }

  /** The file itself, or every file under a folder (at any depth), by name. */
  private async filesWithin(executor: Database | Transaction, spaceId: string, id: string) {
    const ids = (await assetSubtree(executor, spaceId, id)).filter(it => it.kind === 'file').map(it => it.id);
    if (!ids.length) return [];
    return executor.query.assets.findMany({
      columns: { id: true, parentId: true, name: true, extension: true, legacyId: true },
      // One parameter for all of them: a folder may hold more files than a query takes parameters.
      where: and(eq(assets.spaceId, spaceId), sql`${assets.id} = any(${sql.param(ids)}::uuid[])`),
      orderBy: [asc(sql`lower(${assets.name})`), asc(assets.id)],
    });
  }

  /**
   * The documents whose draft names one of the assets `keys` anywhere in its data, with it: for the caller to walk, since the
   * name alone does not say whether the editor shows it. Read a page at a time.
   */
  private async *draftsNaming(
    executor: Database | Transaction,
    spaceId: string,
    keys: string[],
  ): AsyncGenerator<PlacedDocument & { data: ContentData }> {
    let after: string | undefined;
    for (;;) {
      const page = await executor.query.contents.findMany({
        columns: { id: true, name: true, parentId: true, slug: true, data: true },
        where: and(
          eq(contents.spaceId, spaceId),
          eq(contents.kind, 'document'),
          after ? gt(contents.id, after) : undefined,
          sql`exists (
            select 1 from regexp_matches(${contents.data}::text, ${ASSET_KEYS}, 'g') as named(key)
            where ${namesOneOf(keys)}
          )`,
        ),
        orderBy: [asc(contents.id)],
        limit: DOCUMENT_PAGE,
      });
      for (const { data, ...document } of page) if (data) yield { ...document, data };
      if (page.length < DOCUMENT_PAGE) return;
      after = page.at(-1)?.id;
    }
  }

  /** The published documents that show one of the assets `keys` in any locale, once per key. All of their data is served. */
  private async publishedNaming(
    executor: Database | Transaction,
    spaceId: string,
    keys: string[],
  ): Promise<(PlacedDocument & { key: string })[]> {
    const { rows } = (await executor.execute(sql`
      select distinct c.id, c.name, c.parent_id as "parentId", c.slug, named.key[1] as key
      from ${contentSnapshots} s
      join ${contents} c on c.space_id = s.space_id and c.id = s.content_id
      cross join lateral regexp_matches((s.data -> 'data')::text, ${ASSET_KEYS}, 'g') as named(key)
      where s.space_id = ${spaceId} and s.version = 'published' and ${namesOneOf(keys)}`)) as unknown as {
      rows: (PlacedDocument & { key: string })[];
    };
    return rows;
  }

  /** Locks folder `id` (shared: not deleted or moved meanwhile); `false` when the space has no such folder. */
  private async lockFolder(t: Transaction, spaceId: string, id: string): Promise<boolean> {
    if (!isUuid(id)) return false;
    const [row] = await t.select({ kind: assets.kind }).from(assets).where(this.byId(spaceId, id)).for('share');
    return row?.kind === 'folder';
  }

  private async find(executor: Database | Transaction, spaceId: string, id: string): Promise<AssetEntity | undefined> {
    if (!isUuid(id)) return undefined;
    return executor.query.assets.findFirst({ where: this.byId(spaceId, id) });
  }

  /**
   * The query's filters: the folder's children (the root without `parentId`), or with `deep` everything under it (under
   * the root: the whole space); then the kind, the file type (folders stay, to browse) and the search (the name,
   * anywhere, case-insensitive).
   */
  private where(spaceId: string, query: AssetPageable): SQL | undefined {
    const conditions: SQL[] = [eq(assets.spaceId, spaceId)];
    if (!query.deep) {
      conditions.push(query.parentId ? eq(assets.parentId, query.parentId) : isNull(assets.parentId));
    } else if (query.parentId) {
      // A subquery in the condition: everything below the folder, at any depth.
      conditions.push(sql`${assets.id} in (
        with recursive down(id) as (
          select id from ${assets} where space_id = ${spaceId} and parent_id = ${query.parentId}
          union
          select a.id from down d join ${assets} a on a.space_id = ${spaceId} and a.parent_id = d.id
        )
        select id from down)`);
    }
    if (query.kind) conditions.push(eq(assets.kind, query.kind));
    const mime = query.fileType && ASSET_FILE_TYPE_MIME[query.fileType];
    if (mime) conditions.push(or(eq(assets.kind, 'folder'), like(assets.type, `${escapeLike(mime)}%`)) as SQL);
    if (query.search) conditions.push(ilike(assets.name, containsPattern(query.search)));
    return and(...conditions);
  }

  private byId(spaceId: string, id: string) {
    return and(eq(assets.spaceId, spaceId), eq(assets.id, id));
  }
}
