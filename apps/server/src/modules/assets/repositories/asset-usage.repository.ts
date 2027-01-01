import { type AssetReplacement, type AssetUsage, type ContentData, contentRefs, replaceAsset, shownAssets } from '@localess/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { isUuid } from '../../../infra/database/id.js';
import { assets, contents, contentSnapshots, schemas as schemaTable } from '../../../infra/database/schema.js';
import type { Transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { dropContentDrafts, dropContentLinks, moveContentVersions } from '../../../shared/data-rules/content-snapshots.js';
import type { AssetEntity } from '../../../shared/entities/asset.entity.js';
import { assetSubtree } from '../../../shared/queries/asset-tree.query.js';
import { firstByPath, folderPaths, withPaths } from '../../../shared/queries/content-tree.query.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { schemasByName } from '../../../shared/transformers/schema.transformer.js';

type PlacedDocument = { id: string; name: string; parentId: string | null; slug: string };

/** Documents read at a time when their data is walked: all of it is loaded. */
const DOCUMENT_PAGE = 100;
/** Published documents rewritten at a time, each with a snapshot per locale. */
const PUBLISHED_PAGE = 50;
/** What may name an asset in a document's JSON: the `uri` of a value, or an address (`…/assets/<id>`) in a text. */
const ASSET_KEYS = '(?:"uri"\\s*:\\s*"|/assets/)([A-Za-z0-9_-]+)';

/** A UUID is the same in capitals, and so are the addresses it is served at; a Firestore id is not. */
const assetKey = (key: string): string => (isUuid(key) ? key.toLowerCase() : key);
/** What documents may name a file by: an imported one by its Firestore id too. */
const keysOf = (file: { id: string; legacyId: string | null }): string[] => [file.id, ...(file.legacyId ? [file.legacyId] : [])];
/** Whether what `ASSET_KEYS` found (`named.key`) is one of `keys` (`assetKey`). */
const namesOneOf = (keys: string[]): SQL =>
  sql`(named.key[1] = any(${sql.param(keys)}::text[]) or lower(named.key[1]) = any(${sql.param(keys.filter(isUuid))}::text[]))`;

/** The documents a replaced file was in: those whose draft changed, and those whose published version did. */
export interface ReplacedDocuments {
  drafts: { id: string; fullSlug: string }[];
  published: { id: string; fullSlug: string }[];
}

/**
 * Where the documents of a space use its files, and one file put in the place of another. Both read and write
 * `contents` and `content_snapshots`, as the texts of a document name files too: no column lists them all.
 */
@Injectable()
export class AssetUsageRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
    private readonly spaceLookupRepository: SpaceLookupRepository,
  ) {}

  /**
   * Where file `id`, or any file under folder `id`, is in use: in a document's draft, where the editor shows it in one of
   * the space's locales, or in what is published of it. Read from the data itself, the source of truth (not the
   * `assets` array the editor sends).
   */
  async find(spaceId: string, id: string, tx?: Transaction): Promise<AssetUsage> {
    const executor = tx ?? this.db;
    const files = await this.filesWithin(executor, spaceId, id);
    const byKey = new Map(files.flatMap(it => keysOf(it).map(key => [key, it] as const)));
    const uses = new Map<string, { document: PlacedDocument; files: Set<string>; draft: boolean; published: boolean }>();
    if (byKey.size) {
      // Read here, under the delete's locks: a locale added since shows translations that were hidden.
      const locales = ((await this.spaceLookupRepository.findOne(spaceId, tx))?.spaceLocales ?? []).map(it => it.localeId);
      const keys = [...byKey.keys()];
      const schemas = schemasByName(await executor.query.schemas.findMany({ where: eq(schemaTable.spaceId, spaceId) }));
      for await (const { data, ...document } of this.draftsNaming(executor, spaceId, keys)) {
        const used = [...shownAssets(data, schemas, locales).keys()].flatMap(key => byKey.get(assetKey(key))?.id ?? []);
        if (used.length) uses.set(document.id, { document, files: new Set(used), draft: true, published: false });
      }
      for (const { key, ...document } of await this.publishedNaming(executor, spaceId, keys)) {
        const use = uses.get(document.id) ?? { document, files: new Set<string>(), draft: false, published: true };
        use.published = true;
        uses.set(document.id, use);
        use.files.add(byKey.get(assetKey(key))!.id);
      }
    }
    const documents = [...uses.values()];
    const counts = new Map<string, number>();
    for (const use of documents) for (const file of use.files) counts.set(file, (counts.get(file) ?? 0) + 1);
    const placed = documents.map(it => ({ ...it.document, draft: it.draft, published: it.published }));
    return {
      documents: {
        count: documents.length,
        published: documents.filter(it => it.published).length,
        first: firstByPath(placed, documents.length ? await folderPaths(executor, spaceId) : new Map<string, string>()).map(it => ({
          name: it.name,
          fullSlug: it.fullSlug,
          ...(it.published ? { published: true as const } : {}),
          ...(it.draft ? {} : { publishedOnly: true as const }),
        })),
      },
      files: {
        count: counts.size,
        first: files
          .filter(it => counts.has(it.id))
          .slice(0, 5)
          .map(it => ({
            id: it.id,
            name: it.name,
            extension: it.extension ?? '',
            type: it.type ?? '',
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
      columns: { id: true, parentId: true, name: true, extension: true, type: true, legacyId: true },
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

  /**
   * `to` in the place of `from` wherever a document names it, in its draft (what the editor does not show included, so
   * nothing points to `from` any more) and in what is published of it. For the caller's transaction, which holds the
   * contents lock. Nobody edited or published the documents: `updated_at` and `published_at` stay, so each is as changed,
   * or as published, as before.
   */
  async replace(t: Transaction, spaceId: string, from: AssetEntity, to: AssetEntity): Promise<ReplacedDocuments> {
    const keys = keysOf(from);
    const keysAfter = keysOf(to);
    const by: AssetReplacement = {
      replaces: id => keys.includes(assetKey(id)),
      id: to.id,
      isReplacement: id => keysAfter.includes(assetKey(id)),
      altBefore: from.alt,
      alt: to.alt,
    };
    const drafts: PlacedDocument[] = [];
    let page: { id: string; data: ContentData }[] = [];
    for await (const { data, ...document } of this.draftsNaming(t, spaceId, keys)) {
      drafts.push(document);
      if (page.push({ id: document.id, data }) < DOCUMENT_PAGE) continue;
      await this.updateDrafts(t, spaceId, page, by);
      page = [];
    }
    await this.updateDrafts(t, spaceId, page, by);
    const published = [...new Map((await this.publishedNaming(t, spaceId, keys)).map(it => [it.id, it])).values()];
    for (let i = 0; i < published.length; i += PUBLISHED_PAGE) {
      const ids = published.slice(i, i + PUBLISHED_PAGE).map(it => it.id);
      await this.updatePublished(t, spaceId, ids, by);
    }

    const changed = new Set([...drafts, ...published].map(it => it.id));
    if (!changed.size) return { drafts: [], published: [] };
    await dropContentDrafts(
      t,
      spaceId,
      drafts.map(it => it.id),
    );
    await dropContentLinks(t, spaceId);
    await moveContentVersions(t, spaceId, { published: published.length > 0 });
    for (const id of changed) await this.eventService.publish({ spaceId, entity: 'contents', id, op: 'updated' }, t);
    const folders = await folderPaths(t, spaceId);
    const placed = (documents: PlacedDocument[]) => withPaths(documents, folders).map(({ id, fullSlug }) => ({ id, fullSlug }));
    return { drafts: placed(drafts), published: placed(published) };
  }

  private async updateDrafts(
    t: Transaction,
    spaceId: string,
    documents: { id: string; data: ContentData }[],
    by: AssetReplacement,
  ): Promise<void> {
    if (!documents.length) return;
    const rows = documents.map(it => {
      const data = replaceAsset(it.data, by);
      return { id: it.id, data: JSON.stringify(data), assets: JSON.stringify(contentRefs(data).assets) };
    });
    await t.execute(sql`
      update ${contents} c set data = m.data::jsonb, assets = array(select jsonb_array_elements_text(m.assets::jsonb))
      from unnest(${sql.param(rows.map(it => it.id))}::uuid[], ${sql.param(rows.map(it => it.data))}::text[],
                  ${sql.param(rows.map(it => it.assets))}::text[]) as m(id, data, assets)
      where c.space_id = ${spaceId} and c.id = m.id`);
  }

  /** Only the file changes in what is published of `ids`: their drafts' other edits stay unpublished. */
  private async updatePublished(t: Transaction, spaceId: string, ids: string[], by: AssetReplacement): Promise<void> {
    const snapshots = await t.query.contentSnapshots.findMany({
      columns: { contentId: true, locale: true, data: true },
      where: and(
        eq(contentSnapshots.spaceId, spaceId),
        eq(contentSnapshots.version, 'published'),
        inArray(contentSnapshots.contentId, ids),
      ),
    });
    const rows = snapshots.map(({ contentId, locale, data }) => {
      const listed = data.assets && [...new Set(data.assets.map(it => (by.replaces(it) ? by.id : it)))].sort();
      // Spread over the stored object: the keys keep their place, the document its field order.
      const after = { ...data, ...(data.data ? { data: replaceAsset(data.data, by) } : {}), ...(listed ? { assets: listed } : {}) };
      return { contentId, locale, data: JSON.stringify(after) };
    });
    await t.execute(sql`
      update ${contentSnapshots} s set data = m.data::json, built_at = ${new Date()}
      from unnest(${sql.param(rows.map(it => it.contentId))}::uuid[], ${sql.param(rows.map(it => it.locale))}::text[],
                  ${sql.param(rows.map(it => it.data))}::text[]) as m(content_id, locale, data)
      where s.space_id = ${spaceId} and s.version = 'published' and s.content_id = m.content_id and s.locale = m.locale`);
  }
}
