import type { TranslationImportResult, TranslationNodePageable, TranslationPageable, TranslationTranslate } from '@localess/shared';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, arrayOverlaps, asc, desc, eq, gt, ilike, inArray, not, or, type SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { newUuid } from '../../../infra/database/id.js';
import { translations } from '../../../infra/database/schema.js';
import { isUniqueViolation, type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { dropTranslationDrafts } from '../../../shared/data-rules/translation-drafts.js';
import type { TranslationEntity } from '../../../shared/entities/translation.entity.js';
import { containsPattern, escapeLike, offsetOf } from '../../../shared/utils/paging.js';

export type NewTranslation = Pick<TranslationEntity, 'key' | 'locales' | 'labels' | 'description'>;
export type TranslationUpdate = Partial<Pick<TranslationEntity, 'key' | 'labels' | 'description'>>;

type Change = { id?: string; op: 'created' | 'updated' | 'deleted' };

/** Rows per statement of the key-addressed writes: 1 000 rows of 4 parameters stay far below Postgres's 65 535. */
const CHUNK_SIZE = 1000;

/**
 * Entries in key order: two requests writing the same keys lock their rows in the same order, so they wait for each
 * other instead of deadlocking (the order sent can be anything: a file's order, reversed, nested or flat).
 */
function byKey<T>(items: T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

function chunks<T>(items: T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK_SIZE) result.push(items.slice(i, i + CHUNK_SIZE));
  return result;
}

/** The filter of both views, and the space's locales (what "translated in every locale" counts against). */
export type TranslationFilter = Omit<TranslationPageable, 'page' | 'size' | 'sort' | 'direction'>;

/** One level of the tree, before its translations are read: the segment, whether a key ends there, the keys below. */
export interface TranslationNodeRow {
  name: string;
  isKey: boolean;
  children: number;
}

/**
 * The `translations` rows of a space. Every write, in one transaction: the change, the space's draft maps dropped (the
 * next draft request builds them, under a new cv) and a `translations` change event per changed row. A key already
 * taken in the space is a `ConflictException`.
 */
@Injectable()
export class TranslationRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /** For the app: by key, in the database collation. */
  findAll(spaceId: string): Promise<TranslationEntity[]> {
    return this.db.query.translations.findMany({ where: eq(translations.spaceId, spaceId), orderBy: [asc(translations.key)] });
  }

  /** For the public API and export files: by key in byte order, so the order consumers have always seen stays stable. */
  findAllInByteOrder(spaceId: string): Promise<TranslationEntity[]> {
    return this.db.query.translations.findMany({
      where: eq(translations.spaceId, spaceId),
      orderBy: [asc(sql`${translations.key} collate "C"`)],
    });
  }

  /** One page of the list, filtered (`where`), by the query's sort, then the id so equal values page stably. */
  findPage(spaceId: string, query: TranslationPageable, localeIds: string[]): Promise<TranslationEntity[]> {
    const order = query.direction === 'desc' ? desc : asc;
    const column = { key: translations.key, createdAt: translations.createdAt, updatedAt: translations.updatedAt }[query.sort];
    return this.db.query.translations.findMany({
      where: this.where(spaceId, query, localeIds),
      orderBy: [order(column), asc(translations.id)],
      limit: query.size,
      offset: offsetOf(query),
    });
  }

  /** How many keys match the filter. */
  findPageCount(spaceId: string, query: TranslationFilter, localeIds: string[]): Promise<number> {
    return this.db.$count(translations, this.where(spaceId, query, localeIds));
  }

  /**
   * One level of the tree below `parent` (none: the top level), from the keys that match the filter: each segment once,
   * by name as the list sorts keys (the database collation; byte order breaks ties), with whether a key ends there and how
   * many matching keys lie below. A group without a match is not there. The prefix match uses the byte-order index.
   */
  async findNodes(
    spaceId: string,
    query: TranslationNodePageable,
    localeIds: string[],
  ): Promise<{ rows: TranslationNodeRow[]; total: number }> {
    const prefix = query.parent ? `${query.parent}.` : '';
    const segments = sql`
      SELECT split_part(substr(${translations.key}, ${prefix.length + 1}), '.', 1) AS name, ${translations.key} AS key
      FROM ${translations}
      WHERE ${this.where(spaceId, query, localeIds)}
        AND ${translations.key} COLLATE "C" LIKE ${`${escapeLike(prefix)}%`}`;
    const order = query.direction === 'desc' ? sql`DESC` : sql`ASC`;
    const [rows, [{ total }]] = await Promise.all([
      this.db.execute<{ name: string; is_key: boolean; children: number }>(sql`
        SELECT name, bool_or(key = ${prefix} || name) AS is_key, (count(*) FILTER (WHERE key <> ${prefix} || name))::int AS children
        FROM (${segments}) AS level
        GROUP BY name
        ORDER BY name ${order}, name COLLATE "C" ${order}
        LIMIT ${query.size} OFFSET ${offsetOf(query)}`),
      this.db.execute<{ total: number }>(sql`SELECT count(DISTINCT name)::int AS total FROM (${segments}) AS level`).then(it => it.rows),
    ]);
    return { rows: rows.rows.map(it => ({ name: it.name, isKey: it.is_key, children: it.children })), total };
  }

  /** Every label the space's translations carry, in byte order. */
  async findLabels(spaceId: string): Promise<string[]> {
    const result = await this.db.execute<{ label: string }>(sql`
      SELECT label FROM (SELECT DISTINCT unnest(${translations.labels}) AS label FROM ${translations} WHERE ${translations.spaceId} = ${spaceId}) AS labels
      ORDER BY label COLLATE "C"`);
    return result.rows.map(it => it.label);
  }

  findByKeys(spaceId: string, keys: string[]): Promise<TranslationEntity[]> {
    if (!keys.length) return Promise.resolve([]);
    return this.db.query.translations.findMany({ where: this.byKeys(spaceId, keys) });
  }

  findOne(spaceId: string, id: string): Promise<TranslationEntity | undefined> {
    return this.db.query.translations.findFirst({ where: this.byId(spaceId, id) });
  }

  /** Answers the new translation's id. */
  async create(spaceId: string, values: NewTranslation, tx?: Transaction): Promise<string> {
    const id = newUuid();
    await this.write(spaceId, tx, async t => {
      await t.insert(translations).values({ id, spaceId, ...values });
      return { result: undefined, changed: [{ id, op: 'created' }] };
    });
    return id;
  }

  /** The translation is checked by the service; the change event only when a row changed. */
  update(spaceId: string, id: string, values: TranslationUpdate, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      const changed = await t.update(translations).set(values).where(this.byId(spaceId, id)).returning({ id: translations.id });
      return { result: undefined, changed: changed.length ? [{ id, op: 'updated' }] : [] };
    });
  }

  /** One locale's value; an empty `value` removes it. The translation is checked by the service. */
  updateLocale(spaceId: string, id: string, locale: string, value: string, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      const changed = await t
        .update(translations)
        .set({ locales: this.localeValue(locale, value) })
        .where(this.byId(spaceId, id))
        .returning({ id: translations.id });
      return { result: undefined, changed: changed.length ? [{ id, op: 'updated' }] : [] };
    });
  }

  /** One locale's value of every key of the space; `''` for a key without one. */
  async findLocaleValues(spaceId: string, locale: string): Promise<Map<string, string>> {
    const rows = await this.db
      .select({ key: translations.key, value: sql<string>`coalesce(${translations.locales} ->> ${locale}, '')` })
      .from(translations)
      .where(eq(translations.spaceId, spaceId));
    return new Map(rows.map(it => [it.key, it.value]));
  }

  /**
   * One locale's texts from a file, one change event for all of them: a missing key is created, a key without a text gets
   * it, and one with another text only with `replace`. Decided per row as it is written, so a text someone saved
   * meanwhile is kept without `replace`, and one in another locale always.
   */
  importLocale(
    spaceId: string,
    locale: string,
    values: Record<string, string>,
    replace: boolean,
    tx?: Transaction,
  ): Promise<TranslationImportResult> {
    const text = sql`excluded.locales ->> ${locale}`;
    return this.write(spaceId, tx, async t => {
      const result: TranslationImportResult = { added: 0, replaced: 0 };
      for (const chunk of chunks(byKey(Object.entries(values), ([key]) => key))) {
        const rows = await t
          .insert(translations)
          .values(chunk.map(([key, value]) => ({ id: newUuid(), spaceId, key, locales: { [locale]: value } })))
          .onConflictDoUpdate({
            target: [translations.spaceId, translations.key],
            set: { locales: sql`${translations.locales} || excluded.locales` },
            setWhere: replace ? sql`${translations.locales} ->> ${locale} IS DISTINCT FROM ${text}` : this.isEmpty(locale),
          })
          // `old` is the row before the update; all null for one just created.
          .returning({ before: sql<string | null>`old.locales ->> ${locale}` });
        for (const { before } of rows) {
          if (before) result.replaced++;
          else result.added++;
        }
      }
      return { result, changed: result.added || result.replaced ? [{ op: 'updated' }] : [] };
    });
  }

  /** The next `limit` translations Translate Locale has to go through (`translatable`), by id. */
  findTranslatable(spaceId: string, query: TranslationTranslate, limit: number): Promise<TranslationEntity[]> {
    return this.db.query.translations.findMany({
      where: this.translatable(spaceId, query),
      orderBy: [asc(translations.id)],
      limit,
    });
  }

  findTranslatableCount(spaceId: string, query: TranslationTranslate): Promise<number> {
    return this.db.$count(translations, this.translatable(spaceId, query));
  }

  /**
   * One locale's value of several translations, one change event for all of them. `onlyEmpty`: one whose value was filled
   * meanwhile keeps it. Answers the ids of those written.
   */
  updateLocaleValues(
    spaceId: string,
    locale: string,
    values: { id: string; key: string; value: string }[],
    onlyEmpty: boolean,
    tx?: Transaction,
  ): Promise<string[]> {
    return this.write(spaceId, tx, async t => {
      const written: string[] = [];
      for (const { id, value } of byKey(values, it => it.key)) {
        const rows = await t
          .update(translations)
          .set({ locales: this.localeValue(locale, value) })
          .where(and(this.byId(spaceId, id), onlyEmpty ? this.isEmpty(locale) : undefined))
          .returning({ id: translations.id });
        written.push(...rows.map(it => it.id));
      }
      return { result: written, changed: written.length ? [{ op: 'updated' }] : [] };
    });
  }

  /** The event only when a row went (deleted meanwhile: nothing to announce). */
  delete(spaceId: string, id: string, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      const deleted = await t.delete(translations).where(this.byId(spaceId, id)).returning({ id: translations.id });
      return { result: undefined, changed: deleted.length ? [{ id, op: 'deleted' }] : [] };
    });
  }

  deleteAll(spaceId: string, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      await t.delete(translations).where(eq(translations.spaceId, spaceId));
      return { result: undefined, changed: [{ op: 'deleted' }] };
    });
  }

  // The Management API's translation actions address translations by key and answer the keys they changed, so the caller
  // can name what it skipped (a concurrent write included). They write in key order (no deadlock between two requests)
  // and insert and delete in chunks: a query carries at most 65 535 parameters, and a file can hold tens of thousands
  // of keys. An update is one statement per key.

  /** Every key of the space, in byte order (as the stored-values read lists them). */
  async findKeysInByteOrder(spaceId: string): Promise<string[]> {
    const rows = await this.db.query.translations.findMany({
      columns: { key: true },
      where: eq(translations.spaceId, spaceId),
      orderBy: [asc(sql`${translations.key} collate "C"`)],
    });
    return rows.map(it => it.key);
  }

  /** New translations with a value for `locale`; a key the space already has (concurrent create included) is left alone. */
  insertKeys(spaceId: string, locale: string, values: Record<string, string>, tx?: Transaction): Promise<string[]> {
    const entries = byKey(Object.entries(values), ([key]) => key);
    if (!entries.length) return Promise.resolve([]);
    return this.write(spaceId, tx, async t => {
      const inserted: string[] = [];
      for (const chunk of chunks(entries)) {
        const rows = await t
          .insert(translations)
          .values(chunk.map(([key, value]) => ({ id: newUuid(), spaceId, key, locales: { [locale]: value } })))
          .onConflictDoNothing({ target: [translations.spaceId, translations.key] })
          .returning({ key: translations.key });
        inserted.push(...rows.map(it => it.key));
      }
      return { result: inserted, changed: inserted.length ? [{ op: 'updated' }] : [] };
    });
  }

  /** `locale`'s value of existing translations; a missing key or an equal value is left alone. */
  updateLocaleByKeys(spaceId: string, locale: string, values: Record<string, string>, tx?: Transaction): Promise<string[]> {
    const entries = byKey(Object.entries(values), ([key]) => key);
    if (!entries.length) return Promise.resolve([]);
    return this.write(spaceId, tx, async t => {
      const updated: string[] = [];
      for (const [key, value] of entries) {
        const rows = await t
          .update(translations)
          .set({ locales: this.localeValue(locale, value) })
          .where(and(this.byKeys(spaceId, [key]), sql`${translations.locales} ->> ${locale} IS DISTINCT FROM ${value}`))
          .returning({ key: translations.key });
        updated.push(...rows.map(it => it.key));
      }
      return { result: updated, changed: updated.length ? [{ op: 'updated' }] : [] };
    });
  }

  /** Whole translations, every locale; a missing key is left alone. */
  deleteByKeys(spaceId: string, keys: string[], tx?: Transaction): Promise<string[]> {
    if (!keys.length) return Promise.resolve([]);
    return this.write(spaceId, tx, async t => {
      const deleted: string[] = [];
      for (const chunk of chunks(byKey(keys, key => key))) {
        const rows = await t.delete(translations).where(this.byKeys(spaceId, chunk)).returning({ key: translations.key });
        deleted.push(...rows.map(it => it.key));
      }
      return { result: deleted, changed: deleted.length ? [{ op: 'updated' }] : [] };
    });
  }

  private async write<T>(
    spaceId: string,
    tx: Transaction | undefined,
    work: (tx: Transaction) => Promise<{ result: T; changed: Change[] }>,
  ): Promise<T> {
    try {
      return await transaction(this.db, tx, async t => {
        const { result, changed } = await work(t);
        if (changed.length) {
          await dropTranslationDrafts(t, spaceId);
          for (const it of changed) await this.eventService.publish({ spaceId, entity: 'translations', ...it }, t);
        }
        return result;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('A translation with this key already exists');
      throw error;
    }
  }

  /** The `locales` value with `locale` set to `value`, or removed when `value` is empty. */
  private localeValue(locale: string, value: string) {
    return value
      ? sql`jsonb_set(${translations.locales}, ${`{${locale}}`}::text[], ${JSON.stringify(value)}::jsonb)`
      : sql`${translations.locales} - ${locale}::text`;
  }

  /**
   * The filter of both views. `status` counts the space's locales with a value (`localeIds`): all of them, some, none;
   * `localeStatus` asks for a non-blank value in `locale`.
   */
  private where(spaceId: string, query: TranslationFilter, localeIds: string[]): SQL | undefined {
    const conditions: SQL[] = [eq(translations.spaceId, spaceId)];
    const valueIn = (locale: string) => sql`(${translations.locales} ->> ${locale})`;
    // The key in any letter case: the add and rename dialogs refuse a key that differs only in case.
    if (query.key) conditions.push(sql`lower(${translations.key}) = lower(${query.key})`);
    if (query.search) {
      const pattern = containsPattern(query.search);
      conditions.push(
        (query.locale
          ? or(ilike(translations.key, pattern), sql`${valueIn(query.locale)} ILIKE ${pattern}`)
          : ilike(translations.key, pattern)) as SQL,
      );
    }
    if (query.label?.length) conditions.push(arrayOverlaps(translations.labels, query.label));
    if (query.status?.length) {
      const filled = localeIds.length
        ? sql.join(
            localeIds.map(id => sql`(coalesce(${valueIn(id)}, '') <> '')::int`),
            sql` + `,
          )
        : sql`0`;
      const all = localeIds.length;
      const states = query.status.map(status =>
        status === 'translated'
          ? sql`(${filled}) = ${all} AND ${all} > 0`
          : status === 'untranslated'
            ? sql`(${filled}) = 0`
            : sql`(${filled}) BETWEEN 1 AND ${all - 1}`,
      );
      conditions.push(or(...states) as SQL);
    }
    if (query.localeStatus?.length && query.locale) {
      const blank = sql`btrim(coalesce(${valueIn(query.locale)}, '')) = ''`;
      if (query.localeStatus.length === 1) conditions.push(query.localeStatus[0] === 'untranslated' ? blank : sql`NOT ${blank}`);
    }
    return and(...conditions);
  }

  /** With a source value and, unless `overwrite`, no target value; after `after`, in the order of the id. */
  private translatable(spaceId: string, { sourceLocale, targetLocale, overwrite, after }: TranslationTranslate): SQL | undefined {
    return and(
      eq(translations.spaceId, spaceId),
      after ? gt(translations.id, after) : undefined,
      not(this.isEmpty(sourceLocale)),
      overwrite ? undefined : this.isEmpty(targetLocale),
    );
  }

  private isEmpty(locale: string): SQL {
    return sql`coalesce(${translations.locales} ->> ${locale}, '') = ''`;
  }

  private byId(spaceId: string, id: string) {
    return and(eq(translations.spaceId, spaceId), eq(translations.id, id));
  }

  private byKeys(spaceId: string, keys: string[]) {
    return and(eq(translations.spaceId, spaceId), inArray(translations.key, keys));
  }
}
