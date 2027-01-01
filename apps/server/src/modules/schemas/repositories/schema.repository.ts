import {
  collectDeprecations,
  collectLosses,
  type ContentData,
  holdsBlockOf,
  isSchemaInUse,
  type Schema,
  type SchemaChangeLoss,
  type SchemaDeprecation,
  type SchemaEnumValue,
  type SchemaField,
  SchemaFieldKind,
  type SchemaLeftOut,
  type SchemaPushLosses,
  type SchemaPushResponse,
  schemasLosing,
  SchemaType,
  schemaTypeNameClash,
  type SchemaUsage,
  type SchemaUsageDocuments,
  unacceptedLosses,
} from '@localess/shared';
import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { newUuid } from '../../../infra/database/id.js';
import { contents, schemas } from '../../../infra/database/schema.js';
import { isUniqueViolation, type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { lockContents } from '../../../shared/data-rules/content-snapshots.js';
import type { SchemaEntity, SchemaInsertEntity } from '../../../shared/entities/schema.entity.js';
import { folderPaths, withPaths } from '../../../shared/queries/content-tree.query.js';
import { applySchemaPushPlan, lockSchemaReferences, lockSchemas, schemaNames } from '../../../shared/queries/schema.query.js';
import { schemasByName, toSchema } from '../../../shared/transformers/schema.transformer.js';
import { newNameErrors, type SchemaPushPlan, typeNameClashMessage } from '../../../shared/utils/schema.utils.js';
import { KeyedWorkLimiter, WorkLimiterFullError } from '../../../shared/utils/work-limiter.js';
import { inUseMessage, lossMessages, lostMessage, unaskedMessage } from '../utils/schema-conflicts.js';
import { leftOutUsages, usedByFields } from '../utils/schema-usage.js';

export type SchemaColumns = Pick<
  SchemaInsertEntity,
  'type' | 'displayName' | 'description' | 'labels' | 'previewField' | 'fields' | 'values' | 'deprecated' | 'deprecatedDescription'
>;
export type NewSchema = { name: string } & SchemaColumns;

/** Documents read at a time when their data is walked: all of it is loaded. */
const DOCUMENT_PAGE = 100;
/** Schema writes of one space that wait for the one that runs; any more are refused (503). */
const WRITE_QUEUE = 50;

/** What a write may take off the website (`acceptedLosses` of its request), and the locales the space serves content in. */
export interface LossRules<T> {
  accepted: T[];
  locales: string[];
}
/** What a push may lose of one schema (its name as `id`). */
export type AcceptedLosses = { id: string; losses: SchemaChangeLoss[] };

/** Why a push was not written (`errors`, and `losses` when that is why), or what became of the schemas it asked to delete. */
export type PushOutcome = { errors: string[]; losses: SchemaPushLosses[]; deleted: string[] } & Pick<SchemaPushResponse, 'kept'>;

const refusedPush = (errors: string[], losses: SchemaPushLosses[] = []): PushOutcome => ({ errors, losses, deleted: [], kept: [] });

type PlacedDocument = { name: string; parentId: string | null; slug: string };

type Change = { id: string; op: 'created' | 'updated' | 'deleted' };

/** Paths are computed (content-tree.query.ts): the first five by path in byte order, as `collate "C"` sorted them. */
function usageDocuments(documents: PlacedDocument[], folders: Map<string, string>): SchemaUsageDocuments {
  const first = withPaths(documents, folders)
    .sort((a, b) => (a.fullSlug < b.fullSlug ? -1 : a.fullSlug > b.fullSlug ? 1 : 0))
    .slice(0, 5)
    .map(it => ({ name: it.name, fullSlug: it.fullSlug }));
  return { count: documents.length, first };
}

/** `fields` with every block reference to `from` (the schema itself) renamed to `to`. */
function renameSelfReferences(fields: SchemaField[], from: string, to: string): SchemaField[] {
  return fields.map(field =>
    (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) && field.schemas?.includes(from)
      ? { ...field, schemas: field.schemas.map(it => (it === from ? to : it)) }
      : field,
  );
}

/** 409 when `name` takes the type name of one of `names`, in any case (`hero-banner` and `HeroBanner`). */
function requireFreeTypeName(name: string, names: string[]): void {
  const other = schemaTypeNameClash(name, names);
  if (other) throw new ConflictException(typeNameClashMessage(name, other));
}

/**
 * The `schemas` rows of a space. Every app write runs in one transaction with a `schemas` change event per row it
 * changed (content snapshots stay: a draft is rebuilt when its document changes); the service has checked the space and
 * the schema. What a write must not break is checked again under the row's lock (409, the service's message): a
 * schema in use is neither renamed nor deleted, the schemas an update refers to must still be there. The writes of a space
 * run one at a time, so each is checked against what the one before left: they wait here (`oneAtATime`), before they take
 * a database connection, or a space with many writes would leave none for the others; `lockSchemas` holds back another
 * instance's. A new name already taken in the space, or taking the type name of another schema (`schemaTypeNameClash`),
 * is a `ConflictException`.
 */
@Injectable()
export class SchemaRepository {
  private readonly writes = new KeyedWorkLimiter(1, WRITE_QUEUE);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /** For the app: by name, in the database collation. */
  findAll(spaceId: string, type?: SchemaType): Promise<SchemaEntity[]> {
    return this.db.query.schemas.findMany({
      where: type ? and(eq(schemas.spaceId, spaceId), eq(schemas.type, type)) : eq(schemas.spaceId, spaceId),
      orderBy: [asc(schemas.name)],
    });
  }

  /** For the public API, the OpenAPI document and the push: by name in byte order, as Firestore returned documents. */
  findAllInByteOrder(spaceId: string): Promise<SchemaEntity[]> {
    return this.db.query.schemas.findMany({ where: eq(schemas.spaceId, spaceId), orderBy: [asc(sql`${schemas.name} collate "C"`)] });
  }

  findOne(spaceId: string, id: string): Promise<SchemaEntity | undefined> {
    return this.db.query.schemas.findFirst({ where: this.byId(spaceId, id) });
  }

  /**
   * What uses schema `name`: the fields of the other schemas that refer to it (a schema referring to itself goes with
   * it), the documents created with it, and those whose draft holds blocks of it: how many, and the first five by full
   * slug (byte order).
   */
  async findUsage(spaceId: string, name: string, tx?: Transaction): Promise<SchemaUsage> {
    const executor = tx ?? this.db;
    const schemas = await this.findAllByName(executor, spaceId);
    return (await this.usages(executor, spaceId, [name], schemas, schemas)).get(name)!;
  }

  /**
   * The schemas `names` of the space, and what uses each once `changed` are written, in the order of `names`. Of two that
   * nothing but each other uses, neither is in use (`leftOutUsages`).
   */
  async findLeftOut(spaceId: string, names: string[], changed: Schema[], tx?: Transaction): Promise<SchemaLeftOut[]> {
    if (!names.length) return [];
    const executor = tx ?? this.db;
    const before = await this.findAllByName(executor, spaceId);
    const after = new Map([...before, ...changed.map(it => [it.name, it] as const)]);
    return leftOutUsages(await this.usages(executor, spaceId, names, after, before));
  }

  /**
   * `findUsage` of each of `names`, with the space's schemas as `byName` has them. A block counts too where only the
   * schemas `before` show it: a push that takes its field away hides it, and undoing that has to find its schema.
   */
  private async usages(
    executor: Database | Transaction,
    spaceId: string,
    names: string[],
    byName: Map<string, Schema>,
    before: Map<string, Schema>,
  ): Promise<Map<string, SchemaUsage>> {
    const documents = await executor.query.contents.findMany({
      columns: { name: true, parentId: true, slug: true, schema: true },
      where: and(eq(contents.spaceId, spaceId), inArray(contents.schema, names)),
    });
    const nodes = names.filter(it => byName.get(it)?.type === SchemaType.NODE);
    const holders = new Map(nodes.map(it => [it, [] as PlacedDocument[]]));
    if (nodes.length) {
      for await (const { data, ...document } of this.documentsNaming(executor, spaceId, nodes))
        for (const [name, found] of holders)
          if (holdsBlockOf(data, name, byName) || (before !== byName && holdsBlockOf(data, name, before))) found.push(document);
    }
    const folders = await folderPaths(executor, spaceId);
    return new Map(
      names.map(name => [
        name,
        {
          fields: usedByFields(name, byName),
          contents: usageDocuments(
            documents.filter(it => it.schema === name),
            folders,
          ),
          blocks: usageDocuments(holders.get(name) ?? [], folders),
        },
      ]),
    );
  }

  /**
   * What the space's drafts serve in `locales` (the space's) that they no longer do once `changed` are written, all at
   * once, and out of which documents: by schema, in byte order of the name, each one's losses in the order of its fields
   * or values. `changed`: the schemas as they will be, stored ones and new ones; only name, type, fields and values
   * count.
   */
  async findLosses(spaceId: string, changed: Schema[], locales: string[], tx?: Transaction): Promise<SchemaPushLosses[]> {
    const executor = tx ?? this.db;
    const before = await this.findAllByName(executor, spaceId);
    const after = new Map([...before, ...changed.map(it => [it.name, it] as const)]);
    const names = schemasLosing(before, after);
    if (!names.length) return [];
    const losses = collectLosses<PlacedDocument>(before, after, locales);
    for await (const { data, ...document } of this.documentsNaming(executor, spaceId, names)) losses.add(document, data);
    const folders = await folderPaths(executor, spaceId);
    return losses.result(documents => usageDocuments(documents, folders));
  }

  /** What still uses the deprecated schemas, fields and values, by the schema they are of, in byte order of its name. */
  async findDeprecations(spaceId: string, locales: string[]): Promise<SchemaDeprecation[]> {
    const byName = await this.findAllByName(this.db, spaceId);
    const deprecations = collectDeprecations(byName, locales);
    if (deprecations.names.length)
      for await (const { data } of this.documentsNaming(this.db, spaceId, deprecations.names)) deprecations.add(data);
    const roots = [...byName.values()].filter(it => it.type === SchemaType.ROOT && it.deprecated).map(it => it.name);
    const documents = new Map<string, number>();
    for (const it of roots) documents.set(it, await this.db.$count(contents, and(eq(contents.spaceId, spaceId), eq(contents.schema, it))));
    return deprecations.result(documents);
  }

  private async findAllByName(executor: Database | Transaction, spaceId: string): Promise<Map<string, Schema>> {
    return schemasByName(await executor.query.schemas.findMany({ where: eq(schemas.spaceId, spaceId) }));
  }

  /**
   * The documents whose draft names one of the schemas `names` as a `_schema` (or the legacy `schema`) at any depth, the document's own
   * included, with their data: for the caller to walk, since the name alone does not say where it is. Read a page at a
   * time. Published snapshots don't matter: the next publish builds them from the draft.
   */
  private async *documentsNaming(
    executor: Database | Transaction,
    spaceId: string,
    names: string[],
  ): AsyncGenerator<PlacedDocument & { data: ContentData }> {
    let after: string | undefined;
    for (;;) {
      const page = await executor.query.contents.findMany({
        columns: { id: true, name: true, parentId: true, slug: true, data: true },
        where: and(
          eq(contents.spaceId, spaceId),
          eq(contents.kind, 'document'),
          after ? gt(contents.id, after) : undefined,
          sql`jsonb_path_exists(${contents.data}, 'lax $.** ? (@._schema == $names[*] || @.schema == $names[*])', ${JSON.stringify({ names })}::jsonb)`,
        ),
        orderBy: [asc(contents.id)],
        limit: DOCUMENT_PAGE,
      });
      for (const { data, ...document } of page) if (data) yield { ...document, data };
      if (page.length < DOCUMENT_PAGE) return;
      after = page.at(-1)?.id;
    }
  }

  /**
   * Answers the new schema's id; 409 when the name, or its type name, is taken. A new enum that fields already take their
   * options from (they named one that was missing: old or imported data) starts with the options the documents have
   * chosen: they are served as long as there is no such enum, and an empty one would take them off the website.
   */
  async create(spaceId: string, values: NewSchema, locales: string[], tx?: Transaction): Promise<string> {
    const id = newUuid();
    await this.write(spaceId, tx, async t => {
      await lockSchemas(t, spaceId);
      requireFreeTypeName(values.name, await schemaNames(t, spaceId));
      const chosen = values.type === 'enum' && !values.values ? await this.chosenOptions(t, spaceId, values.name, locales) : [];
      await t.insert(schemas).values({ id, spaceId, ...values, ...(chosen.length ? { values: chosen } : {}) });
      return [{ id, op: 'created' }];
    });
    return id;
  }

  /** The options that documents hold of the enum `name`, which is not there yet, each named as its value. */
  private async chosenOptions(t: Transaction, spaceId: string, name: string, locales: string[]): Promise<SchemaEnumValue[]> {
    const empty: Schema = { id: '', name, type: SchemaType.ENUM, values: [], createdAt: '', updatedAt: '' };
    const losses = (await this.findLosses(spaceId, [empty], locales, t)).flatMap(it => it.losses);
    return losses.flatMap(it => (it.reason === 'value-removed' ? [{ name: it.value, value: it.value }] : []));
  }

  /**
   * Waits for the other schema writes of the space: two at once, each checked before the other is there,
   * could take content away together that neither loses alone. The schemas its fields refer to are locked until the
   * commit, so they can not go meanwhile; one already gone since
   * the service checked is a 409 (nothing written). So is a loss of content that was not accepted (`findLosses`): the
   * documents, or the stored schema, changed since the editor asked. A schema deleted meanwhile: nothing written, no
   * event.
   */
  update(
    spaceId: string,
    id: string,
    values: Omit<SchemaColumns, 'type'>,
    rules: LossRules<SchemaChangeLoss>,
    tx?: Transaction,
  ): Promise<void> {
    return this.write(spaceId, tx, async t => {
      await lockSchemas(t, spaceId);
      const current = await this.lock(t, spaceId, id);
      if (!current) return [];
      const lost = await lockSchemaReferences(t, spaceId, [{ name: current.name, fields: values.fields }]);
      if (lost.length) throw new ConflictException(lostMessage(lost));
      const changed = toSchema({ ...current, ...values });
      const accepted = [{ id: current.name, losses: rules.accepted }];
      const refused = unacceptedLosses(await this.findLosses(spaceId, [changed], rules.locales, t), accepted);
      if (refused.length) throw new ConflictException(`${unaskedMessage(refused)} ${lossMessages(refused).join('. ')}`);
      await t.update(schemas).set(values).where(this.byId(spaceId, id));
      return [{ id, op: 'updated' }];
    });
  }

  /**
   * Changes the name; 409 (nothing written) while anything uses the current one. The row is locked first, so no
   * content can take the old name between the check and the write; 409 too when another schema takes the new name, or
   * its type name (its own may be spelled differently). Its own fields that allow it (a NODE nesting itself) follow the
   * new name.
   */
  rename(spaceId: string, id: string, name: string, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      await lockSchemas(t, spaceId);
      const names = await schemaNames(t, spaceId);
      const current = await this.lockUnused(t, spaceId, id);
      if (!current) return [];
      requireFreeTypeName(
        name,
        names.filter(it => it !== current.name),
      );
      await t
        .update(schemas)
        .set({ name, fields: current.fields && renameSelfReferences(current.fields, current.name, name) })
        .where(this.byId(spaceId, id));
      return [{ id, op: 'updated' }];
    });
  }

  /** 409 (nothing deleted) while anything uses the schema, checked under its row lock as a rename. */
  delete(spaceId: string, id: string, tx?: Transaction): Promise<void> {
    return this.write(spaceId, tx, async t => {
      if (!(await this.lockUnused(t, spaceId, id))) return [];
      await t.delete(schemas).where(this.byId(spaceId, id));
      return [{ id, op: 'deleted' }];
    });
  }

  /**
   * Writes a push plan (CLI schema push) in one transaction, one schema write of the space at a time (as `update`), and
   * deletes the schemas `deleteUnused` that nothing uses once it is written; then publishes one `schemas` change event
   * without an id when anything changed (every open schema view refetches). Answers, writing nothing, why it no longer
   * holds: since it was planned a new name was taken, or a schema its fields refer to went (the others stay locked
   * until the commit); or, as `losses`, what it takes off the website that was not accepted. A schema in use is `kept`,
   * which refuses nothing.
   */
  applyPushPlan(
    spaceId: string,
    plan: SchemaPushPlan,
    changed: Schema[],
    rules: LossRules<AcceptedLosses> & { deleteUnused: string[] },
    tx?: Transaction,
  ): Promise<PushOutcome> {
    return this.oneAtATime(spaceId, tx, async t => {
      await lockSchemas(t, spaceId);
      // Before any row of a schema is locked, as creating a document does it.
      if (rules.deleteUnused.length) await lockContents(t, spaceId);
      const taken = plan.creates.length ? newNameErrors(plan, await schemaNames(t, spaceId)) : [];
      if (taken.length) return refusedPush(taken);
      const written = [...plan.creates, ...plan.updates].map(it => ({ name: it.id, fields: 'fields' in it ? it.fields : undefined }));
      const lost = await lockSchemaReferences(t, spaceId, written);
      if (lost.length) return refusedPush([lostMessage(lost)]);
      const losses = unacceptedLosses(await this.findLosses(spaceId, changed, rules.locales, t), rules.accepted);
      if (losses.length) return refusedPush(lossMessages(losses), losses);
      const { deleted, kept } = await this.lockLeftOut(t, spaceId, rules.deleteUnused, changed);
      await applySchemaPushPlan(t, spaceId, plan);
      if (deleted.length) await t.delete(schemas).where(this.byNames(spaceId, deleted));
      if (written.length || deleted.length) await this.eventService.publish({ spaceId, entity: 'schemas', op: 'updated' }, t);
      return { errors: [], losses: [], deleted, kept };
    });
  }

  /**
   * Which of the schemas `names` a push of `changed` deletes, since nothing uses them once it is written, and which it
   * keeps: checked under their row locks as `delete`, before the push is written, as `left-out` answers it. Those not
   * there are left out. In byte order of the name.
   */
  private async lockLeftOut(
    t: Transaction,
    spaceId: string,
    names: string[],
    changed: Schema[],
  ): Promise<Pick<PushOutcome, 'deleted' | 'kept'>> {
    if (!names.length) return { deleted: [], kept: [] };
    const rows = await t
      .select({ name: schemas.name })
      .from(schemas)
      .where(this.byNames(spaceId, names))
      .orderBy(asc(sql`${schemas.name} collate "C"`))
      .for('update');
    const leftOut = await this.findLeftOut(
      spaceId,
      rows.map(it => it.name),
      changed,
      t,
    );
    return {
      deleted: leftOut.filter(it => !isSchemaInUse(it.usage)).map(it => it.id),
      kept: leftOut.filter(it => isSchemaInUse(it.usage)),
    };
  }

  /** Locks schema `id` (`.for('update')`: the relational API has no lock); `undefined` when it is not there. */
  private async lock(t: Transaction, spaceId: string, id: string): Promise<SchemaEntity | undefined> {
    const [current] = await t.select().from(schemas).where(this.byId(spaceId, id)).for('update');
    return current;
  }

  /**
   * Locks schema `id`; `undefined` when it is not there, 409 when anything uses it. The contents lock comes first, as
   * creating a document takes the two: a document being saved is waited for, and its blocks are seen.
   */
  private async lockUnused(t: Transaction, spaceId: string, id: string): Promise<SchemaEntity | undefined> {
    await lockContents(t, spaceId);
    const current = await this.lock(t, spaceId, id);
    if (!current) return undefined;
    const usage = await this.findUsage(spaceId, current.name, t);
    if (isSchemaInUse(usage)) throw new ConflictException(inUseMessage(current.name, usage));
    return current;
  }

  /**
   * The work in one transaction, once the other schema writes of the space are done; 503 when too many wait already.
   * Given the caller's transaction, at once: it has its connection.
   */
  private async oneAtATime<T>(spaceId: string, tx: Transaction | undefined, work: (tx: Transaction) => Promise<T>): Promise<T> {
    if (tx) return transaction(this.db, tx, work);
    try {
      return await this.writes.run(spaceId, () => transaction(this.db, undefined, work));
    } catch (error) {
      if (error instanceof WorkLimiterFullError)
        throw new ServiceUnavailableException('Too many schema changes of this space at once. Nothing was changed: try again');
      throw error;
    }
  }

  /** The work in one transaction (the caller's, given one), then an event per row it changed. */
  private async write(spaceId: string, tx: Transaction | undefined, work: (tx: Transaction) => Promise<Change[]>): Promise<void> {
    try {
      await this.oneAtATime(spaceId, tx, async t => {
        for (const it of await work(t)) await this.eventService.publish({ spaceId, entity: 'schemas', ...it }, t);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('A schema with this name already exists');
      throw error;
    }
  }

  private byNames(spaceId: string, names: string[]) {
    return and(eq(schemas.spaceId, spaceId), inArray(schemas.name, names));
  }

  private byId(spaceId: string, id: string) {
    return and(eq(schemas.spaceId, spaceId), eq(schemas.id, id));
  }
}
