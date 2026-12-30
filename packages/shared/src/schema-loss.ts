import { contentSchemaId, isListedBlock, servedValue } from './content.js';
import type { ContentData } from './models/content.model.js';
import { isFieldTranslatable, type Schema, type SchemaField, SchemaFieldKind, type SchemaFieldLoss } from './models/schema.model.js';

/*
 * What a change of a schema's fields takes out of the content the API serves (`extractContent`): asked before the schema
 * is saved, since nothing else says it. The values stay in the drafts.
 */

/** What decides how a field's value is read: one block, a list of blocks, or a value of its own. */
function shapeOf(field: SchemaField): 'block' | 'blocks' | 'value' {
  if (field.kind === SchemaFieldKind.SCHEMA) return 'block';
  return field.kind === SchemaFieldKind.SCHEMAS ? 'blocks' : 'value';
}

/**
 * What `after` no longer serves of the fields in `before`, in their order: a field that is gone (deleted or renamed: the
 * same here, a new name starts empty), one that changed between a value, a block and a list of blocks, and each schema a
 * block field no longer lists.
 */
export function fieldLosses(before: SchemaField[], after: SchemaField[]): SchemaFieldLoss[] {
  const byName = new Map(after.map(it => [it.name, it]));
  return before.flatMap((field): SchemaFieldLoss[] => {
    const next = byName.get(field.name);
    if (!next) return [{ reason: 'field-removed', field: field.name }];
    if (shapeOf(next) !== shapeOf(field)) return [{ reason: 'kind-changed', field: field.name }];
    return blockSchemas(field)
      .filter(it => !blockSchemas(next).includes(it))
      .map(it => ({ reason: 'schema-unlisted', field: field.name, schema: it }));
  });
}

function blockSchemas(field: SchemaField): string[] {
  return field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS ? (field.schemas ?? []) : [];
}

/** The blocks of `holder` in `field` that are served. */
function servedBlocks(holder: ContentData, field: SchemaField, schemas: Map<string, Schema>): ContentData[] {
  const value: unknown = holder[field.name];
  const values: unknown[] = shapeOf(field) === 'block' ? [value] : shapeOf(field) === 'blocks' && Array.isArray(value) ? value : [];
  return values.filter(it => isListedBlock(field, it, schemas));
}

/** Whether `holder` serves a value for `field`, in any locale: an empty text or list is none. */
function servesValue(holder: ContentData, field: SchemaField, schemas: Map<string, Schema>): boolean {
  const localised = `${field.name}_i18n_`;
  return Object.keys(holder).some(key => {
    if (key !== field.name && !(isFieldTranslatable(field) && key.startsWith(localised))) return false;
    const value = servedValue(field, holder[key], schemas);
    return value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);
  });
}

/**
 * Which of `losses` (`fieldLosses` of schema `name`) take something out of `content`: out of the content itself, when
 * it is of that schema, or a served block of it at any depth. `schemas` as they are before the change. Without
 * recursion: nothing limits how deep blocks nest.
 */
export function lossesIn(content: ContentData, name: string, losses: SchemaFieldLoss[], schemas: Map<string, Schema>): SchemaFieldLoss[] {
  const fieldsOf = (schema: Schema | undefined): SchemaField[] => (schema && 'fields' in schema ? (schema.fields ?? []) : []);
  const changed = new Map(fieldsOf(schemas.get(name)).map(it => [it.name, it]));
  const left = new Set(losses);
  const holders: ContentData[] = [content];
  for (let holder = holders.pop(); holder && left.size; holder = holders.pop()) {
    if (contentSchemaId(holder) === name) {
      for (const loss of left) {
        const field = changed.get(loss.field);
        if (!field) continue;
        const blocks = servedBlocks(holder, field, schemas);
        const lost = loss.schema
          ? blocks.some(it => contentSchemaId(it) === loss.schema)
          : blocks.length > 0 || (shapeOf(field) === 'value' && servesValue(holder, field, schemas));
        if (lost) left.delete(loss);
      }
    }
    for (const field of fieldsOf(schemas.get(contentSchemaId(holder))))
      for (const it of servedBlocks(holder, field, schemas)) holders.push(it);
  }
  return losses.filter(it => !left.has(it));
}
