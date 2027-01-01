import { isSchemaInUse, type Schema, type SchemaFieldRef, type SchemaLeftOut, SchemaType, type SchemaUsage } from '@localess/shared';

import { fieldRefersTo } from '../../../shared/utils/schema.utils.js';

/**
 * The fields of the other schemas that refer to schema `name` (one that refers to itself goes with it), in byte order of
 * the schema's name.
 */
export function usedByFields(name: string, schemas: Map<string, Schema>): SchemaFieldRef[] {
  return [...schemas.values()]
    .filter(it => it.name !== name)
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap(it =>
      it.type === SchemaType.ENUM
        ? []
        : (it.fields ?? []).filter(field => fieldRefersTo(field, name)).map(field => ({ schema: it.name, field: field.name })),
    );
}

/**
 * What uses each of these schemas when the unused ones go together: a field of one that goes is no use. Those only used
 * by each other are therefore not in use (`onlyWith` says which go together); one that a document needs keeps every
 * schema its fields name.
 */
export function leftOutUsages(usages: Map<string, SchemaUsage>): SchemaLeftOut[] {
  const going = new Set([...usages].filter(([, it]) => !isSchemaInUse({ ...it, fields: [] })).map(([name]) => name));
  const staying = (it: SchemaUsage) => it.fields.filter(field => !going.has(field.schema));
  let count: number;
  do {
    count = going.size;
    for (const name of going) if (staying(usages.get(name)!).length) going.delete(name);
  } while (going.size < count);
  return [...usages].map(([id, usage]) => ({
    id,
    usage: { ...usage, fields: staying(usage) },
    onlyWith: going.has(id) ? [...new Set(usage.fields.map(it => it.schema))] : [],
  }));
}
