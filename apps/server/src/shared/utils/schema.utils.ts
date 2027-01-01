import {
  Schema,
  SCHEMA_PREVIEW_FIELD_KINDS,
  SchemaComponentExport,
  SchemaEnumExport,
  SchemaEnumValue,
  SchemaExport,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
  schemaTypeName,
  schemaTypeNameClash,
  storedField,
  storedSettings,
} from '@localess/shared';

import { isLabelsEqual } from './labels.utils.js';
import { stableStringify } from './stable-json.js';

/** Whether `field` refers to schema `name`: allows it as a block (`schemas`) or takes its options from it (`source`). */
export function fieldRefersTo(field: SchemaField, name: string): boolean {
  if (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) return field.schemas?.includes(name) ?? false;
  if (field.kind === SchemaFieldKind.OPTION || field.kind === SchemaFieldKind.OPTIONS) return field.source === name;
  return false;
}

/** One problem of a reference: the schema it names is missing, or of another type than the field needs. */
function referenceProblem(target: string, types: ReadonlyMap<string, SchemaType>, wanted: SchemaType): string {
  return types.has(target)
    ? `'${target}', which is not ${wanted === SchemaType.ENUM ? 'an' : 'a'} ${wanted} schema`
    : `'${target}', which does not exist`;
}

/** The problems of one field's references: blocks (`schemas`) must be NODE schemas, options (`source`) an ENUM. */
export function fieldReferenceProblems(field: SchemaField, types: ReadonlyMap<string, SchemaType>): { target: string; problem: string }[] {
  if (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) {
    return (field.schemas ?? [])
      .filter(it => types.get(it) !== SchemaType.NODE)
      .map(it => ({ target: it, problem: `field '${field.name}' allows ${referenceProblem(it, types, SchemaType.NODE)}` }));
  }
  if ((field.kind === SchemaFieldKind.OPTION || field.kind === SchemaFieldKind.OPTIONS) && types.get(field.source) !== SchemaType.ENUM) {
    return [
      {
        target: field.source,
        problem: `field '${field.name}' takes its options from ${referenceProblem(field.source, types, SchemaType.ENUM)}`,
      },
    ];
  }
  return [];
}

/** Why `previewField` can not be the preview: not a field of the schema, or of a kind that can not be one. */
export function previewFieldProblem(previewField: string | undefined | null, fields: SchemaField[]): string | undefined {
  if (!previewField) return undefined;
  const field = fields.find(it => it.name === previewField);
  if (!field) return `preview field '${previewField}' is not a field of the schema`;
  if (!SCHEMA_PREVIEW_FIELD_KINDS.includes(field.kind))
    return `preview field '${previewField}' is a ${field.kind} field, which can not be a preview`;
  return undefined;
}

/**
 * The rules across a ROOT/NODE schema's fields, against `types` (every schema of the space by name, as it will be):
 * field names unique (case-sensitive), the preview one of its fields of a previewable kind, blocks (`schemas`) NODE
 * schemas, options (`source`) an ENUM. Answers the problems, empty when there are none.
 */
export function checkSchemaFields(
  schema: { previewField?: string | null; fields?: SchemaField[] | null },
  types: ReadonlyMap<string, SchemaType>,
): string[] {
  const fields = schema.fields ?? [];
  const names = fields.map(it => it.name);
  const problems = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))].map(
    name => `field '${name}' is defined more than once`,
  );
  const preview = previewFieldProblem(schema.previewField, fields);
  if (preview) problems.push(preview);
  for (const field of fields) problems.push(...fieldReferenceProblems(field, types).map(it => it.problem));
  return problems;
}

/** The schema names `fields` refer to, by the type they need: blocks (`schemas`) NODE, options (`source`) ENUM. */
export function schemaReferences(fields: SchemaField[]): Map<string, SchemaType> {
  const references = new Map<string, SchemaType>();
  for (const field of fields) {
    if (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS)
      for (const it of field.schemas ?? []) references.set(it, SchemaType.NODE);
    if (field.kind === SchemaFieldKind.OPTION || field.kind === SchemaFieldKind.OPTIONS) references.set(field.source, SchemaType.ENUM);
  }
  return references;
}

/**
 * Result of planSchemaPush: the classified changes a schema push would apply.
 */
export interface SchemaPushPlan {
  /** Schemas not present on the server yet. */
  creates: SchemaExport[];
  /** Schemas present on the server with different content. */
  updates: SchemaExport[];
  /** Schema ids present on both sides with identical content. */
  unchanged: string[];
  /** Violations that block the whole push: type changes, broken references, fields that don't check. */
  errors: string[];
}

/**
 * Convert a stored schema into its export representation (no timestamps, no absent optionals). Exports, the SDK
 * and Code as Source identify a schema by its name, carried as `id`.
 * @param {string} id the schema's name
 * @param {Schema} schema stored schema document data
 * @return {SchemaExport} export representation
 */
export function docSchemaToExport(id: string, schema: Schema): SchemaExport {
  if (schema.type === SchemaType.ENUM) {
    const out: SchemaEnumExport = { id, type: schema.type };
    if (schema.displayName) out.displayName = schema.displayName;
    if (schema.description) out.description = schema.description;
    if (schema.labels?.length) out.labels = schema.labels;
    if (schema.deprecated) out.deprecated = true;
    if (schema.deprecated && schema.deprecatedDescription) out.deprecatedDescription = schema.deprecatedDescription;
    if (schema.values) out.values = schema.values.map(storedSettings);
    return out;
  }
  const out: SchemaComponentExport = { id, type: schema.type };
  if (schema.displayName) out.displayName = schema.displayName;
  if (schema.description) out.description = schema.description;
  if (schema.labels?.length) out.labels = schema.labels;
  if (schema.deprecated) out.deprecated = true;
  if (schema.deprecated && schema.deprecatedDescription) out.deprecatedDescription = schema.deprecatedDescription;
  if (schema.previewField) out.previewField = schema.previewField;
  if (schema.fields) out.fields = schema.fields.map(storedField);
  return out;
}

/** Fields and enum values as compared: a space may hold what was stored before `storedSettings` (`required: false`). */
const fieldsKey = (fields: SchemaField[] | undefined): string => stableStringify((fields ?? []).map(storedField));
const valuesKey = (values: SchemaEnumValue[] | undefined): string => stableStringify((values ?? []).map(storedSettings));

/**
 * Returns true if any imported field differs from the existing Firestore schema document.
 * Compares type, displayName, description, labels, deprecated and its description for all schema types.
 * For ROOT/NODE schemas, also compares previewField and fields array (deep, key-order-insensitive, a switch that is off
 * as one left out).
 * For ENUM schemas, also compares the values array (the same way).
 * @param {Schema} existing - the current Firestore schema document
 * @param {SchemaExport} imported - the schema data parsed from the import file
 * @return {boolean} true if at least one field has changed
 */
export function isSchemaChanged(existing: Schema, imported: SchemaExport): boolean {
  if (existing.type !== imported.type) return true;
  // What says nothing is the same as none, on both sides.
  const from = storedSettings(existing);
  const to = storedSettings(imported);
  if (from.displayName !== to.displayName) return true;
  if (from.description !== to.description) return true;
  if (!isLabelsEqual(from.labels, to.labels)) return true;
  if (from.deprecated !== to.deprecated) return true;
  if (from.deprecatedDescription !== to.deprecatedDescription) return true;
  if (
    (existing.type === SchemaType.ROOT || existing.type === SchemaType.NODE) &&
    (imported.type === SchemaType.ROOT || imported.type === SchemaType.NODE)
  ) {
    if ((existing.previewField || undefined) !== (imported.previewField || undefined)) return true;
    if (fieldsKey(existing.fields) !== fieldsKey(imported.fields)) return true;
  }
  if (existing.type === SchemaType.ENUM && imported.type === SchemaType.ENUM) {
    if (valuesKey(existing.values) !== valuesKey(imported.values)) return true;
  }
  return false;
}

/** Why `name` can not be a new schema's name: it takes the type name of the schema `other`, or one that differs only in case. */
export function typeNameClashMessage(name: string, other: string): string {
  const [typeName, otherTypeName] = [schemaTypeName(name), schemaTypeName(other)];
  return typeName === otherTypeName
    ? `Schema '${name}' takes the type name ${typeName}, as the schema '${other}' does: use another name`
    : `Schema '${name}' takes the type name ${typeName}, which differs only in case from ${otherTypeName} of the schema '${other}': use another name`;
}

/** Why the new schemas of `plan` can not be written next to `names`, the space's names now: some came since the plan. */
export function newNameErrors(plan: SchemaPushPlan, names: string[]): string[] {
  return plan.creates.flatMap(({ id }) => {
    if (names.includes(id)) return [`Schema '${id}' was created meanwhile`];
    const other = schemaTypeNameClash(id, names);
    return other ? [typeNameClashMessage(id, other)] : [];
  });
}

/** `schema`, its fields and its values as they are stored: nothing that is off (`storedField`). */
function storedSchema(schema: SchemaExport): SchemaExport {
  const own = storedSettings(schema);
  return own.type === SchemaType.ENUM
    ? { ...own, ...(own.values && { values: own.values.map(storedSettings) }) }
    : { ...own, ...(own.fields && { fields: own.fields.map(storedField) }) };
}

/**
 * The changes a schema push would apply: creates and updates only (schemas left out of the push are kept).
 * @param {Map<string, Schema>} existing current schemas keyed by name
 * @param {SchemaExport[]} pushed the pushed schema definitions
 * @return {SchemaPushPlan} classified plan with the errors that block it
 */
export function planSchemaPush(existing: Map<string, Schema>, pushed: SchemaExport[]): SchemaPushPlan {
  const incoming = pushed.map(storedSchema);
  const creates: SchemaExport[] = [];
  const updates: SchemaExport[] = [];
  const unchanged: string[] = [];
  const errors: string[] = [];
  for (const schema of incoming) {
    const orig = existing.get(schema.id);
    if (!orig) creates.push(schema);
    else if (orig.type !== schema.type) {
      // Same rule as the App API: documents need a ROOT schema, SCHEMA/SCHEMAS fields a NODE and OPTION/OPTIONS
      // fields an ENUM, and a schema outside the push that uses this one is never re-checked.
      errors.push(
        `Schema '${schema.id}': its type is ${orig.type} and can't change to ${schema.type}. Use a new name, or delete the schema in the app first.`,
      );
    } else if (isSchemaChanged(orig, schema)) updates.push(schema);
    else unchanged.push(schema.id);
  }
  // A new name takes a type name no other schema takes, as the App API checks.
  const names = new Set([...existing.keys(), ...incoming.map(it => it.id)]);
  for (const schema of creates) {
    const other = schemaTypeNameClash(schema.id, names);
    if (other) errors.push(typeNameClashMessage(schema.id, other));
  }
  // Fields are checked against the schemas as the push leaves them.
  const types = new Map([...existing].map(([name, schema]) => [name, schema.type]));
  for (const schema of incoming) if (!types.has(schema.id)) types.set(schema.id, schema.type);
  for (const schema of [...creates, ...updates]) {
    if (schema.type === SchemaType.ENUM) continue;
    errors.push(...checkSchemaFields(schema, types).map(it => `Schema '${schema.id}': ${it}`));
  }
  return { creates, updates, unchanged, errors };
}
