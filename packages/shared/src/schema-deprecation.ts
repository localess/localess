import { holdsBlockOf } from './content.js';
import type { ContentData } from './models/content.model.js';
import { type Schema, type SchemaDeprecation, SchemaType, type SchemaUsageDocuments } from './models/schema.model.js';
import { collectLosses, schemasLosing } from './schema-loss.js';

/*
 * What still uses the deprecated parts of a space's schemas. A deprecated field or value counts the documents that would
 * lose content if it were deleted now (`lossesIn`): at zero, deleting it takes nothing off the website.
 */

type Schemas = Map<string, Schema>;

/** The schemas without their deprecated fields. */
function withoutDeprecatedFields(schemas: Schemas): Schemas {
  return new Map(
    [...schemas].map(([name, it]) => [name, it.type === SchemaType.ENUM ? it : { ...it, fields: it.fields?.filter(f => !f.deprecated) }]),
  );
}

/** The schemas without the deprecated values of their enums. */
function withoutDeprecatedValues(schemas: Schemas): Schemas {
  return new Map(
    [...schemas].map(([name, it]) => [name, it.type === SchemaType.ENUM ? { ...it, values: it.values?.filter(v => !v.deprecated) } : it]),
  );
}

/** Whether the schema, one of its fields or one of its values is deprecated. */
export function hasDeprecation(schema: Schema): boolean {
  if (schema.deprecated) return true;
  return (schema.type === SchemaType.ENUM ? schema.values : schema.fields)?.some(it => it.deprecated) ?? false;
}

/** How many fields of the other schemas allow `name` or take their options from it. */
function fieldsUsing(schemas: Schemas, name: string): number {
  return [...schemas.values()]
    .filter(it => it.name !== name)
    .flatMap(it => (it.type === SchemaType.ENUM ? [] : (it.fields ?? [])))
    .filter(it => ('schemas' in it && it.schemas?.includes(name)) || ('source' in it && it.source === name)).length;
}

const count = <T>(documents: T[]): SchemaUsageDocuments => ({ count: documents.length, first: [] });

/**
 * Counts what uses everything deprecated in the space: `add` the draft of each document that names one of `names` as a
 * `_schema`, at any depth, once each; then `result`, with the number of documents created with each ROOT schema. `schemas`:
 * all of the space, by name; `locales`: the ones it serves content in. Schemas in byte order of the name.
 */
export function collectDeprecations(schemas: Schemas, locales: readonly string[]) {
  const [noFields, noValues] = [withoutDeprecatedFields(schemas), withoutDeprecatedValues(schemas)];
  const ofFields = collectLosses<null>(schemas, noFields, locales);
  const ofValues = collectLosses<null>(schemas, noValues, locales);
  const nodes = [...schemas.values()].filter(it => it.type === SchemaType.NODE && it.deprecated).map(it => it.name);
  const holders = new Map(nodes.map(it => [it, 0]));
  return {
    /** Of a document that names none of them, nothing is counted. Empty: no need to read any. */
    names: [...new Set([...schemasLosing(schemas, noFields), ...schemasLosing(schemas, noValues), ...nodes])],
    add(content: ContentData): void {
      ofFields.add(null, content);
      ofValues.add(null, content);
      for (const node of nodes) if (holdsBlockOf(content, node, schemas)) holders.set(node, (holders.get(node) ?? 0) + 1);
    },
    result(documentsOf: ReadonlyMap<string, number>): SchemaDeprecation[] {
      const documents = new Map<string, number>();
      for (const { id, losses } of [...ofFields.result(count), ...ofValues.result(count)]) {
        for (const it of losses) {
          if (it.reason === 'field-removed') documents.set(JSON.stringify([id, 'field', it.field]), it.documents.count);
          else if (it.reason === 'value-removed') documents.set(JSON.stringify([id, 'value', it.value]), it.documents.count);
        }
      }
      const left = (name: string, kind: 'field' | 'value', key: string) => documents.get(JSON.stringify([name, kind, key])) ?? 0;
      return [...schemas.values()]
        .filter(hasDeprecation)
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((it): SchemaDeprecation => {
          const fields = it.type === SchemaType.ENUM ? [] : (it.fields ?? []);
          const values = it.type === SchemaType.ENUM ? (it.values ?? []) : [];
          return {
            schema: it.name,
            ...(it.deprecated && {
              usage: {
                documents: (it.type === SchemaType.ROOT ? documentsOf.get(it.name) : holders.get(it.name)) ?? 0,
                fields: fieldsUsing(schemas, it.name),
              },
            }),
            fields: fields.filter(f => f.deprecated).map(f => ({ name: f.name, documents: left(it.name, 'field', f.name) })),
            values: values.filter(v => v.deprecated).map(v => ({ value: v.value, documents: left(it.name, 'value', v.value) })),
          };
        });
    },
  };
}
