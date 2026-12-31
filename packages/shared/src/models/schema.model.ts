import type { Timestamp } from './timestamp.js';

export enum SchemaType {
  ROOT = 'root',
  NODE = 'node',
  ENUM = 'enum',
}

export type Schema = SchemaComponent | SchemaEnum;

/**
 * A schema's name (the App API, the push and the web dialog check the same rule): a letter
 * first, then letters, digits, `-`, `_` and `.`, a letter or digit last; 2 to {@link SCHEMA_NAME_MAX_LENGTH} characters;
 * and taking a type name ({@link schemaTypeName}) that no other schema of the space takes, in any case, and that does
 * not start with {@link RESERVED_SCHEMA_PREFIX}.
 */
export const SCHEMA_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_.-]*[a-zA-Z0-9]$/;
export const SCHEMA_NAME_MAX_LENGTH = 50;
/** The longest name of a field: 30 before 5.4.0. */
export const SCHEMA_FIELD_NAME_MAX_LENGTH = 50;
/** The longest display name of a field: 30 before 5.4.0. */
export const SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH = 50;
/**
 * The start of every type name Localess gives its own types: the fixed components of the generated OpenAPI spec
 * (`LocalessContent`) and the types the CLI's `type generate` declares (`LocalessContentAsset`). No schema can take one, so
 * Localess can add a type without a clash.
 */
export const RESERVED_SCHEMA_PREFIX = 'Localess';

/**
 * The name a schema's types and components take (the CLI's `type generate` and `schema pull`, the SDKs' component
 * names): `-`, `_` and `.` separate words, and every word starts upper case, as the name does. `hero-banner`,
 * `hero_banner`, `heroBanner` and `HeroBanner` all take `HeroBanner`.
 */
export const schemaTypeName = (name: string): string =>
  name.replace(/[-_.]+([a-zA-Z0-9])/g, (_, c: string) => c.toUpperCase()).replace(/^[a-z]/, c => c.toUpperCase());

/**
 * Of `names`, the first other than `name` that takes the same type name ({@link schemaTypeName}), in any case: macOS and
 * Windows take `HeroCard.tsx` and `Herocard.tsx` for one file.
 */
export const schemaTypeNameClash = (name: string, names: Iterable<string>): string | undefined => {
  const typeName = schemaTypeName(name).toLowerCase();
  for (const it of names) if (it !== name && schemaTypeName(it).toLowerCase() === typeName) return it;
  return undefined;
};

/**
 * Whether the name's type name ({@link schemaTypeName}) starts with {@link RESERVED_SCHEMA_PREFIX}. Compared as written:
 * `localess-hero` is reserved, `locales-switcher` (`LocalesSwitcher`) is not.
 */
export const isReservedSchemaName = (name: string): boolean => schemaTypeName(name).startsWith(RESERVED_SCHEMA_PREFIX);

/**
 * On its way out, one meaning wherever it stands (a schema, a field, an enum's value): it works where it is used, and the
 * API serves it as before, but it is not offered for new use. Its content is moved elsewhere, and it is deleted once
 * nothing uses it any more (`SchemaDeprecation` counts what still does).
 */
export interface Deprecatable {
  deprecated?: boolean;
  /** What editors and developers are told while it is `deprecated`, e.g. what to use instead. */
  deprecatedDescription?: string;
}

/**
 * A schema, a field or an enum's value as it is stored: nothing about deprecation when it is not deprecated, its message
 * included.
 */
export function withoutIdleDeprecation<T extends Deprecatable>(it: T): T {
  if (it.deprecated) return it;
  const kept = { ...it };
  delete kept.deprecated;
  delete kept.deprecatedDescription;
  return kept;
}

/**
 * `deprecated`, by type: no new documents of a ROOT, no new blocks of a NODE, and an ENUM is not offered to a field that
 * does not use it yet.
 */
export interface SchemaBase extends Deprecatable {
  /** Row id (UUIDv7), used by the App API only. */
  id: string;
  /**
   * Unique per space; what content (`schema`, `_schema`), fields (`schemas`, `source`), the SDK and Code as Source
   * refer to. Exports carry it as `id`.
   */
  name: string;
  type: SchemaType;
  displayName?: string;
  description?: string;
  labels?: string[];

  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface SchemaComponent extends SchemaBase {
  type: SchemaType.ROOT | SchemaType.NODE;
  previewField?: string;
  fields?: SchemaField[];
}

export interface SchemaEnum extends SchemaBase {
  type: SchemaType.ENUM;
  values?: SchemaEnumValue[];
}

/** `deprecated`: it stays where it is chosen, and can not be chosen anew. */
export interface SchemaEnumValue extends Deprecatable {
  name: string;
  value: string;
}

export type SchemaField =
  | SchemaFieldText
  | SchemaFieldTextarea
  | SchemaFieldRichText
  | SchemaFieldMarkdown
  | SchemaFieldNumber
  | SchemaFieldColor
  | SchemaFieldDate
  | SchemaFieldDateTime
  | SchemaFieldBoolean
  | SchemaFieldSchema
  | SchemaFieldSchemas
  | SchemaFieldOption
  | SchemaFieldOptions
  | SchemaFieldLink
  | SchemaFieldReference
  | SchemaFieldReferences
  | SchemaFieldAsset
  | SchemaFieldAssets;

export enum SchemaFieldKind {
  TEXT = 'text',
  TEXTAREA = 'textarea',
  RICH_TEXT = 'richtext',
  MARKDOWN = 'markdown',
  NUMBER = 'number',
  COLOR = 'color',
  DATE = 'date',
  DATETIME = 'datetime',
  BOOLEAN = 'boolean',
  OPTION = 'option',
  OPTIONS = 'options',
  LINK = 'link',
  REFERENCE = 'reference',
  REFERENCES = 'references',
  ASSET = 'asset',
  ASSETS = 'assets',
  SCHEMA = 'schema',
  SCHEMAS = 'schemas',
}

/**
 * `deprecated`: the editor marks it, no longer asks for a value (`isFieldRequired`), and hides it where there is none.
 */
export interface SchemaFieldBase extends Deprecatable {
  name: string;
  kind: SchemaFieldKind;
  displayName?: string;
  required?: boolean;
  description?: string;
}

/** What `isFieldRequired` and `hasOnlyDeprecatedChoices` read of a field: any `SchemaField`, or an editor's form value. */
type FieldRule = Pick<SchemaFieldBase, 'required' | 'deprecated'> & { kind?: SchemaFieldKind; source?: string; schemas?: string[] };

/**
 * Whether a field must have a value: never while it is deprecated, so that it can be emptied, nor while all it could be
 * filled with is (`hasOnlyDeprecatedChoices`), so that a document without a value can be saved. `schemas`: all of the
 * space, by name.
 */
export function isFieldRequired(field: FieldRule, schemas: ReadonlyMap<string, Schema>): boolean {
  return field.required === true && field.deprecated !== true && !hasOnlyDeprecatedChoices(field, schemas);
}

/**
 * Whether every value of an OPTION/OPTIONS field's enum, or every schema a SCHEMA/SCHEMAS field allows, is deprecated:
 * nothing can be chosen or added anew. An enum without values, or a field that allows no schema, is another problem, not
 * this one.
 */
export function hasOnlyDeprecatedChoices(field: FieldRule, schemas: ReadonlyMap<string, Schema>): boolean {
  let choices: (Deprecatable | undefined)[] = [];
  if (field.kind === SchemaFieldKind.OPTION || field.kind === SchemaFieldKind.OPTIONS) {
    const source = schemas.get(field.source ?? '');
    choices = source?.type === SchemaType.ENUM ? (source.values ?? []) : [];
  } else if (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) {
    choices = (field.schemas ?? []).map(it => schemas.get(it));
  }
  return choices.length > 0 && choices.every(it => it?.deprecated === true);
}

/**
 * Mixed into the field kinds that can hold a value per locale. REFERENCE, REFERENCES, SCHEMA and
 * SCHEMAS can't: their value is shared by every locale, and nested blocks translate their own fields.
 */
export interface SchemaFieldTranslatable {
  translatable?: boolean;
}

/** Field kinds that can never be translatable. */
const UNTRANSLATABLE_FIELD_KINDS: ReadonlySet<SchemaFieldKind> = new Set([
  SchemaFieldKind.REFERENCE,
  SchemaFieldKind.REFERENCES,
  SchemaFieldKind.SCHEMA,
  SchemaFieldKind.SCHEMAS,
]);

/**
 * Whether a field holds a value per locale. Always false for REFERENCE, REFERENCES, SCHEMA and
 * SCHEMAS, even when stored data still carries a leftover `translatable` flag on them.
 * @param {SchemaField} field schema field
 * @return {boolean} true when the field is translatable
 */
export function isFieldTranslatable(field: SchemaField): boolean {
  return !UNTRANSLATABLE_FIELD_KINDS.has(field.kind) && 'translatable' in field && field.translatable === true;
}

export interface SchemaFieldText extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.TEXT;
  minLength?: number;
  maxLength?: number;
}

export interface SchemaFieldTextarea extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.TEXTAREA;
  minLength?: number;
  maxLength?: number;
}

export interface SchemaFieldRichText extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.RICH_TEXT;
  minLength?: number;
  maxLength?: number;
}

export interface SchemaFieldMarkdown extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.MARKDOWN;
  minLength?: number;
  maxLength?: number;
}

export interface SchemaFieldNumber extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.NUMBER;
  minValue?: number;
  maxValue?: number;
}

export interface SchemaFieldColor extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.COLOR;
}

export interface SchemaFieldDate extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.DATE;
}

export interface SchemaFieldDateTime extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.DATETIME;
}

export interface SchemaFieldBoolean extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.BOOLEAN;
}

export interface SchemaFieldSchemas extends SchemaFieldBase {
  kind: SchemaFieldKind.SCHEMAS;
  schemas?: string[];
}

export interface SchemaFieldSchema extends SchemaFieldBase {
  kind: SchemaFieldKind.SCHEMA;
  schemas?: string[];
}

export interface SchemaFieldOption extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.OPTION;
  source: string;
}

export interface SchemaFieldOptions extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.OPTIONS;
  source: string;
  minValues?: number;
  maxValues?: number;
}

export interface SchemaFieldLink extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.LINK;
}

export interface SchemaFieldReference extends SchemaFieldBase {
  kind: SchemaFieldKind.REFERENCE;
  path?: string;
}

export interface SchemaFieldReferences extends SchemaFieldBase {
  kind: SchemaFieldKind.REFERENCES;
  path?: string;
}

export interface SchemaFieldAsset extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.ASSET;
  fileType?: AssetFileType;
}

export interface SchemaFieldAssets extends SchemaFieldBase, SchemaFieldTranslatable {
  kind: SchemaFieldKind.ASSETS;
  fileType?: AssetFileType;
}

export enum AssetFileType {
  ANY = 'any',
  IMAGE = 'image',
  VIDEO = 'video',
  TEXT = 'text',
  AUDIO = 'audio',
  APPLICATION = 'application',
}

// Export and Import (files, the public API, the SDK and Code as Source): a schema is identified by its name,
// carried as `id`; the row UUID never leaves the App API.
export type SchemaExport = SchemaComponentExport | SchemaEnumExport;

/** Answer of `POST /api/management/v1/spaces/:spaceId/schemas`: schema names, in the order of the push. */
export interface SchemaPushResponse {
  message: string;
  counts: { created: number; updated: number; unchanged: number; deleted: number };
  ids: { created: string[]; updated: string[]; deleted: string[] };
  /** The ones of `deleteUnused` that were not deleted, since something uses them. */
  kept: SchemaLeftOut[];
}

/**
 * A schema that is in the space and not in a push, and what uses it once the push is applied
 * (`POST …/schemas/left-out`). Fields count only those of schemas that stay: what `isSchemaInUse` says no for can be
 * deleted with the push (`deleteUnused`), two that only use each other included.
 */
export interface SchemaLeftOut {
  /** The schema's name. */
  id: string;
  usage: SchemaUsage;
  /**
   * The names of the other schemas left out, unused as well, that have a field naming this one: it is deleted together
   * with all of them, and in use while one of them stays. In byte order.
   */
  onlyWith: string[];
}
export type SchemaComponentExport = Omit<SchemaComponent, 'id' | 'name' | 'createdAt' | 'updatedAt'> & { /** The name. */ id: string };

export type SchemaEnumExport = Omit<SchemaEnum, 'id' | 'name' | 'createdAt' | 'updatedAt'> & { /** The name. */ id: string };

// App API requests: schema.zod.ts (SchemaCreate, SchemaUpdate, SchemaRename).

/**
 * App API `GET …/schemas/:id/usage`: what uses a schema by name. A schema in use can be neither renamed nor deleted.
 */
export interface SchemaUsage {
  /** The fields of other schemas that allow it (`schemas`) or take their options from it (`source`). */
  fields: SchemaFieldRef[];
  /** The documents created with it (`contents.schema`): a ROOT schema. */
  contents: SchemaUsageDocuments;
  /**
   * The documents whose draft holds a block of it where the editor shows it (`holdsBlockOf`): a NODE schema. A document
   * counts once, however many blocks it holds.
   */
  blocks: SchemaUsageDocuments;
}

/** How many documents, and the first five by full slug. */
export interface SchemaUsageDocuments {
  count: number;
  first: { name: string; fullSlug: string }[];
}

export interface SchemaFieldRef {
  /** The referring schema's name. */
  schema: string;
  field: string;
}

/** Whether anything uses the schema. */
export function isSchemaInUse(usage: SchemaUsage): boolean {
  return usage.fields.length > 0 || usage.contents.count > 0 || usage.blocks.count > 0;
}

/** One schema of a push (its name as `id`) and what pushing it takes out of the documents (`SchemaLoss`), at least one. */
export interface SchemaPushLosses {
  id: string;
  losses: SchemaLoss[];
}

/**
 * What a change of the schemas does to a field's content that the website gets today (`possibleLosses`, `lossesIn`):
 * - `field-removed`: the field is gone, deleted or renamed (a new name starts empty).
 * - `kind-changed`: its new kind can not take the value, so it is no longer served (rich text to a link, text to an option).
 * - `kind-mismatch`: takes nothing away: the old value is still served, but as the new kind does not have it (a text where
 *   a number is expected).
 * - `untranslated`: it is no longer translatable, and another locale has a value of its own.
 * - `translations-restored`: takes nothing away either: it is translatable again, and the document still has a translation
 *   from before, which replaces what the website shows in that locale now.
 * - `source-changed`: it takes its options from another enum, which does not have the chosen one.
 */
export interface SchemaFieldChangeLoss {
  reason: 'field-removed' | 'kind-changed' | 'kind-mismatch' | 'untranslated' | 'translations-restored' | 'source-changed';
  /** The field's name, as stored. */
  field: string;
}

/** A block field no longer allows blocks of `schema`. */
export interface SchemaUnlistedLoss {
  reason: 'schema-unlisted';
  field: string;
  /** The block schema's name. */
  schema: string;
}

/** An enum no longer has `value`, deleted or changed: a loss of the enum, whichever fields take their options from it. */
export interface SchemaValueLoss {
  reason: 'value-removed';
  value: string;
}

/** One loss of one schema: which one is said beside it. */
export type SchemaChangeLoss = SchemaFieldChangeLoss | SchemaUnlistedLoss | SchemaValueLoss;

/**
 * App API `POST …/schemas/:id/losses`: what saving a schema otherwise does to the documents the website gets, each at its
 * next publish. The draft keeps it.
 */
export type SchemaLoss = SchemaChangeLoss & {
  /** The documents whose draft serves it today, at least one. */
  documents: SchemaUsageDocuments;
};

/**
 * What still uses the deprecated parts of one schema (App API and Management API `GET …/schemas/deprecated`): only schemas
 * that are deprecated, or have a deprecated field or value. At zero it can be deleted without taking anything off the
 * website.
 */
export interface SchemaDeprecation {
  /** The schema's name. */
  schema: string;
  /** Of the schema itself, when it is deprecated. */
  usage?: SchemaDeprecationUsage;
  /** Its deprecated fields, in their order, and how many documents' drafts serve a value of them. */
  fields: { name: string; documents: number }[];
  /** An enum's deprecated values, in their order, and how many documents' drafts serve them. */
  values: { value: string; documents: number }[];
}

export interface SchemaDeprecationUsage {
  /** The documents created with a ROOT, or with a block of a NODE (as `SchemaUsage`). None of an ENUM: its `fields` say. */
  documents: number;
  /** The fields of other schemas that allow it or take their options from it. */
  fields: number;
}

const SCHEMA_FIELD_RANGES = [
  ['minLength', 'maxLength', true],
  ['minValue', 'maxValue', false],
  ['minValues', 'maxValues', true],
] as const;

/**
 * A range no value can satisfy: `order`, a minimum above its maximum; `negative`, a length or a count below 0;
 * `fraction`, a length or a count that is not a whole number.
 */
export interface SchemaFieldRangeProblem {
  kind: 'order' | 'negative' | 'fraction';
  /** The property it is on: the minimum, for `order`. */
  key: string;
  message: string;
}

/**
 * A field's impossible ranges, one rule for the push, the App API and the schema editor (and @localess/schema's
 * `validate()`, `field/invalid-range`): a minimum is at most its maximum, and `minLength`, `maxLength`,
 * `minValues` and `maxValues` are whole numbers, not negative. Takes any object, as the editor's form values are untyped.
 */
export function schemaFieldRangeProblems(field: object): SchemaFieldRangeProblem[] {
  const problems: SchemaFieldRangeProblem[] = [];
  const valueOf = (key: string): number | undefined => {
    const value = (field as Record<string, unknown>)[key];
    return typeof value === 'number' ? value : undefined;
  };
  for (const [minKey, maxKey, count] of SCHEMA_FIELD_RANGES) {
    const min = valueOf(minKey);
    const max = valueOf(maxKey);
    if (count) {
      if (min !== undefined && min < 0) problems.push({ kind: 'negative', key: minKey, message: `Field ${minKey} (${min}) is negative` });
      if (max !== undefined && max < 0) problems.push({ kind: 'negative', key: maxKey, message: `Field ${maxKey} (${max}) is negative` });
      for (const [key, value] of [
        [minKey, min],
        [maxKey, max],
      ] as const) {
        if (value !== undefined && !Number.isInteger(value)) {
          problems.push({ kind: 'fraction', key, message: `Field ${key} (${value}) is not a whole number` });
        }
      }
    }
    if (min !== undefined && max !== undefined && min > max) {
      problems.push({
        kind: 'order',
        key: minKey,
        message: `Field ${minKey} (${min}) is greater than ${maxKey} (${max}): no value can satisfy both`,
      });
    }
  }
  return problems;
}

/** Field kinds whose value can be a schema's preview (`previewField`): one short value. */
export const SCHEMA_PREVIEW_FIELD_KINDS: readonly SchemaFieldKind[] = [
  SchemaFieldKind.TEXT,
  SchemaFieldKind.TEXTAREA,
  SchemaFieldKind.NUMBER,
  SchemaFieldKind.COLOR,
  SchemaFieldKind.DATE,
  SchemaFieldKind.DATETIME,
  SchemaFieldKind.BOOLEAN,
  SchemaFieldKind.OPTION,
  SchemaFieldKind.OPTIONS,
];

/** Field kinds whose value is an array. */
export function isSchemaArray(schema: SchemaField): boolean {
  return (
    schema.kind === SchemaFieldKind.SCHEMAS ||
    schema.kind === SchemaFieldKind.REFERENCES ||
    schema.kind === SchemaFieldKind.OPTIONS ||
    schema.kind === SchemaFieldKind.ASSETS
  );
}

/** The file type an Asset or Assets field accepts: its `fileType`, else ANY. */
export function assetFieldFileType(field: SchemaFieldAsset | SchemaFieldAssets): AssetFileType {
  return field.fileType ?? AssetFileType.ANY;
}
