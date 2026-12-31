import { contentSchemaId, isEmptyRichText, isListedBlock, ownValue, servedValue } from './content.js';
import type { ContentData } from './models/content.model.js';
import {
  isFieldTranslatable,
  type Schema,
  type SchemaChangeLoss,
  type SchemaField,
  SchemaFieldKind,
  type SchemaPushLosses,
  SchemaType,
  type SchemaUsageDocuments,
} from './models/schema.model.js';

/*
 * What a change of the schemas takes out of the content the API serves (`extractContent`): asked before it is saved,
 * since nothing else says it. The values stay in the drafts. `before` and `after` are all schemas of the space by name,
 * as stored and as the change leaves them: one change can touch several (a push), and an enum's values matter to the
 * fields of others.
 *
 * `lossesIn` answers for one document, comparing what is served before and after. `possibleLosses` answers without any
 * document, `schemasLosing` which schemas are worth looking for.
 */

/** A loss, and the schema it is of: the one with the field, or the enum. */
export interface SchemaLossOf {
  schema: string;
  loss: SchemaChangeLoss;
}

/**
 * What a loss does to the website: the content goes, an old value `stays` where another kind is expected, or an old
 * translation `returns` over what is shown now.
 */
export type SchemaLossEffect = 'goes' | 'stays' | 'returns';

export function schemaLossEffect({ reason }: Pick<SchemaChangeLoss, 'reason'>): SchemaLossEffect {
  if (reason === 'kind-mismatch') return 'stays';
  return reason === 'translations-restored' ? 'returns' : 'goes';
}

type Schemas = Map<string, Schema>;

/** Kinds that hold plain text, or what reads as it: any of them becomes any of `TEXT_KINDS` without harm. */
const TEXT_LIKE_KINDS: ReadonlySet<SchemaFieldKind> = new Set([
  SchemaFieldKind.TEXT,
  SchemaFieldKind.TEXTAREA,
  SchemaFieldKind.MARKDOWN,
  SchemaFieldKind.COLOR,
  SchemaFieldKind.DATE,
  SchemaFieldKind.DATETIME,
  SchemaFieldKind.OPTION,
]);
const TEXT_KINDS: ReadonlySet<SchemaFieldKind> = new Set([SchemaFieldKind.TEXT, SchemaFieldKind.TEXTAREA, SchemaFieldKind.MARKDOWN]);

const POINTER_KINDS: ReadonlySet<SchemaFieldKind> = new Set([SchemaFieldKind.LINK, SchemaFieldKind.REFERENCE, SchemaFieldKind.ASSET]);

const isBlockKind = (kind: SchemaFieldKind): boolean => kind === SchemaFieldKind.SCHEMA || kind === SchemaFieldKind.SCHEMAS;
const isOptionKind = (kind: SchemaFieldKind): boolean => kind === SchemaFieldKind.OPTION || kind === SchemaFieldKind.OPTIONS;
const sourceOf = (field: SchemaField): string => ('source' in field ? field.source : '');
const listedSchemas = (field: SchemaField): string[] => ('schemas' in field ? (field.schemas ?? []) : []);
const fieldsOf = (schema: Schema | undefined): SchemaField[] => (schema && schema.type !== SchemaType.ENUM ? (schema.fields ?? []) : []);

/** An enum's values, in their order; `undefined` when there is no such enum: then every value is served. */
function valuesOf(schemas: Schemas, name: string): string[] | undefined {
  const schema = schemas.get(name);
  return schema?.type === SchemaType.ENUM ? (schema.values ?? []).map(it => it.value) : undefined;
}

/** Which of enum `from`'s values enum `to` does not have. */
function missingValues(before: Schemas, from: string, after: Schemas, to: string): string[] {
  const kept = valuesOf(after, to);
  return kept ? (valuesOf(before, from) ?? []).filter(it => !kept.includes(it)) : [];
}

/**
 * Every loss the change can cause, whether or not a document holds anything there: in the order of `before`, of its
 * fields, of a field's schemas and of an enum's values.
 */
export function possibleLosses(before: Schemas, after: Schemas): SchemaLossOf[] {
  return [...before].flatMap(([name, schema]): SchemaLossOf[] => {
    const losses =
      schema.type === SchemaType.ENUM
        ? missingValues(before, name, after, name).map((value): SchemaChangeLoss => ({ reason: 'value-removed', value }))
        : possibleFieldLosses(fieldsOf(schema), fieldsOf(after.get(name)), before, after);
    return losses.map(loss => ({ schema: name, loss }));
  });
}

/**
 * The root and node schemas whose content `lossesIn` can find a loss in: those of `possibleLosses`, and for an enum the
 * ones with a field that takes its options from it. An enum that was missing until now counts too: its fields kept every
 * value, and keep only its own from here on.
 */
export function schemasLosing(before: Schemas, after: Schemas): string[] {
  const losing = new Set(possibleLosses(before, after).map(it => it.schema));
  const created = new Set([...after.keys()].filter(it => !before.has(it)));
  return [...before]
    .filter(([, it]) => it.type !== SchemaType.ENUM)
    .filter(([name, it]) => losing.has(name) || fieldsOf(it).some(field => losing.has(sourceOf(field)) || created.has(sourceOf(field))))
    .map(([name]) => name);
}

function possibleFieldLosses(fields: SchemaField[], next: SchemaField[], before: Schemas, after: Schemas): SchemaChangeLoss[] {
  const byName = new Map(next.map(it => [it.name, it]));
  return fields.flatMap((field): SchemaChangeLoss[] => {
    const to = byName.get(field.name);
    if (!to) return [{ reason: 'field-removed', field: field.name }];
    if (isBlockKind(field.kind) || isBlockKind(to.kind)) {
      if (field.kind !== to.kind) return [{ reason: 'kind-changed', field: field.name }];
      return listedSchemas(field)
        .filter(it => !listedSchemas(to).includes(it))
        .map(schema => ({ reason: 'schema-unlisted', field: field.name, schema }));
    }
    const losses: SchemaChangeLoss[] = [];
    if (field.kind !== to.kind) {
      // An option not of the enum, and a rich text where a link is expected, are not served at all.
      const refused = isOptionKind(to.kind) || (field.kind === SchemaFieldKind.RICH_TEXT && POINTER_KINDS.has(to.kind));
      if (refused) losses.push({ reason: 'kind-changed', field: field.name });
      else if (!readsAs(field.kind, to.kind)) losses.push({ reason: 'kind-mismatch', field: field.name });
    } else if (isOptionKind(field.kind) && sourceOf(field) !== sourceOf(to)) {
      if (!valuesOf(before, sourceOf(field)) || missingValues(before, sourceOf(field), after, sourceOf(to)).length)
        losses.push({ reason: 'source-changed', field: field.name });
    }
    if (isFieldTranslatable(field) && !isFieldTranslatable(to)) losses.push({ reason: 'untranslated', field: field.name });
    if (!isFieldTranslatable(field) && isFieldTranslatable(to)) losses.push({ reason: 'translations-restored', field: field.name });
    return losses;
  });
}

function readsAs(from: SchemaFieldKind, to: SchemaFieldKind): boolean {
  return TEXT_LIKE_KINDS.has(from) && TEXT_KINDS.has(to);
}

/** Whether a served value is one: an empty text, list or rich text is none. */
function hasValue(field: SchemaField, value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return field.kind !== SchemaFieldKind.RICH_TEXT || !isEmptyRichText(value);
}

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

/** The blocks of `holder` in `field` that are served. */
function servedBlocks(holder: ContentData, field: SchemaField, schemas: Schemas): ContentData[] {
  const value = ownValue(holder, field.name);
  const values: unknown[] = field.kind === SchemaFieldKind.SCHEMAS ? (Array.isArray(value) ? value : []) : [value];
  return values.filter(it => isListedBlock(field, it, schemas));
}

/** What `holder` loses of a value `field` once it is `to`, or gets back of an old translation. A value of a locale the space no longer has is not served. */
function valueLosses(
  holder: ContentData,
  field: SchemaField,
  to: SchemaField | undefined,
  before: Schemas,
  after: Schemas,
  locales: readonly string[],
): SchemaLossOf[] {
  const own = (loss: SchemaChangeLoss): SchemaLossOf => ({ schema: contentSchemaId(holder), loss });
  const keys = [field.name, ...(isFieldTranslatable(field) ? locales.map(it => `${field.name}_i18n_${it}`) : [])];
  const lost = keys.flatMap((key): SchemaLossOf[] => {
    const value = servedValue(field, ownValue(holder, key), before);
    if (!hasValue(field, value)) return [];
    if (!to) return [own({ reason: 'field-removed', field: field.name })];
    if (isBlockKind(to.kind)) return [own({ reason: 'kind-changed', field: field.name })];
    const next = servedValue(to, ownValue(holder, key), after);
    const losses: SchemaLossOf[] = [];
    if (isOptionKind(to.kind)) {
      const kept = asList(next);
      const gone = asList(value).filter(it => !kept.includes(it));
      if (gone.length && field.kind !== to.kind) losses.push(own({ reason: 'kind-changed', field: field.name }));
      else if (gone.length && sourceOf(field) !== sourceOf(to)) losses.push(own({ reason: 'source-changed', field: field.name }));
      else for (const it of gone) losses.push({ schema: sourceOf(field), loss: { reason: 'value-removed', value: String(it) } });
    } else if (field.kind !== to.kind && !hasValue(to, next)) {
      losses.push(own({ reason: 'kind-changed', field: field.name }));
    } else if (field.kind !== to.kind && !readsAs(field.kind, to.kind) && !(typeof value === 'string' && TEXT_KINDS.has(to.kind))) {
      losses.push(own({ reason: 'kind-mismatch', field: field.name }));
    }
    // What is left of it: does this locale still get it?
    if (key !== field.name && !isFieldTranslatable(to) && hasValue(to, next)) {
      const shared = servedValue(to, ownValue(holder, field.name), after);
      if (JSON.stringify(shared) !== JSON.stringify(next)) losses.push(own({ reason: 'untranslated', field: field.name }));
    }
    return losses;
  });
  if (to && !isFieldTranslatable(field) && isFieldTranslatable(to) && locales.some(it => isTranslationRestored(holder, to, after, it)))
    lost.push(own({ reason: 'translations-restored', field: field.name }));
  return lost;
}

/** Whether `holder` has a translation left of `field`, translatable from now on, that is served in place of the shared value. */
function isTranslationRestored(holder: ContentData, field: SchemaField, schemas: Schemas, locale: string): boolean {
  const translation = servedValue(field, ownValue(holder, `${field.name}_i18n_${locale}`), schemas);
  if (translation === undefined) return false;
  const shared = servedValue(field, ownValue(holder, field.name), schemas);
  // An empty one counts where it hides a value.
  return (hasValue(field, translation) || hasValue(field, shared)) && JSON.stringify(translation) !== JSON.stringify(shared);
}

/** What `holder` loses of its blocks in `field` once it is `to`: the blocks themselves, not what is in them. */
function blockLosses(field: SchemaField, blocks: ContentData[], to: SchemaField | undefined): SchemaChangeLoss[] {
  if (!blocks.length) return [];
  if (!to) return [{ reason: 'field-removed', field: field.name }];
  if (to.kind !== field.kind) return [{ reason: 'kind-changed', field: field.name }];
  return blocks
    .map(contentSchemaId)
    .filter(it => !listedSchemas(to).includes(it))
    .map(schema => ({ reason: 'schema-unlisted', field: field.name, schema }));
}

/**
 * What the change takes out of `content` as it is served in `locales` (the space's): of the content itself and its
 * served blocks at any depth. Each loss once, in the order they are met. Without recursion: nothing limits how deep
 * blocks nest.
 */
export function lossesIn(content: ContentData, before: Schemas, after: Schemas, locales: readonly string[]): SchemaLossOf[] {
  const found = new Map<string, SchemaLossOf>();
  const holders: ContentData[] = [content];
  for (let holder = holders.pop(); holder; holder = holders.pop()) {
    const name = contentSchemaId(holder);
    const next = fieldsOf(after.get(name));
    for (const field of fieldsOf(before.get(name))) {
      const to = next.find(it => it.name === field.name);
      let losses: SchemaLossOf[];
      if (isBlockKind(field.kind)) {
        const blocks = servedBlocks(holder, field, before);
        losses = blockLosses(field, blocks, to).map(loss => ({ schema: name, loss }));
        for (const it of blocks) holders.push(it);
      } else losses = valueLosses(holder, field, to, before, after, locales);
      for (const it of losses) found.set(schemaLossKey(it), it);
    }
  }
  return [...found.values()];
}

/**
 * Gathers what the change takes out of many documents: `add` each one that names a schema of `schemasLosing`, then
 * `result` answers by schema, in byte order of the name, its losses in the order of its fields or values, each with
 * `describe` of the documents it is in.
 */
export function collectLosses<D>(before: Schemas, after: Schemas, locales: readonly string[]) {
  const found = new Map<string, SchemaLossOf & { documents: D[] }>();
  return {
    add(document: D, content: ContentData): void {
      for (const it of lossesIn(content, before, after, locales)) {
        const key = schemaLossKey(it);
        const entry = found.get(key) ?? { ...it, documents: [] };
        entry.documents.push(document);
        found.set(key, entry);
      }
    },
    result(describe: (documents: D[]) => SchemaUsageDocuments): SchemaPushLosses[] {
      // The order of the fields and the values, not the one the documents came in.
      const order = new Set([...possibleLosses(before, after).map(schemaLossKey), ...found.keys()]);
      const inOrder = [...order].flatMap(key => found.get(key) ?? []);
      return [...new Set(inOrder.map(it => it.schema))]
        .sort((a, b) => (a < b ? -1 : 1))
        .map(id => ({
          id,
          losses: inOrder.filter(it => it.schema === id).map(it => ({ ...it.loss, documents: describe(it.documents) })),
        }));
    },
  };
}

/** Which of `losses`, by schema, `accepted` does not name. */
export function unacceptedLosses<T extends { id: string; losses: SchemaChangeLoss[] }>(
  losses: T[],
  accepted: { id: string; losses: SchemaChangeLoss[] }[],
): T[] {
  const keys = new Set(accepted.flatMap(({ id, losses: of }) => of.map(loss => schemaLossKey({ schema: id, loss }))));
  return losses
    .map(it => ({ ...it, losses: it.losses.filter(loss => !keys.has(schemaLossKey({ schema: it.id, loss }))) }))
    .filter(it => it.losses.length);
}

/** The same loss of the same schema has the same key. */
export function schemaLossKey({ schema, loss }: SchemaLossOf): string {
  return JSON.stringify([
    schema,
    loss.reason,
    'field' in loss ? loss.field : null,
    'schema' in loss ? loss.schema : 'value' in loss ? loss.value : null,
  ]);
}
