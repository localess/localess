import { z } from 'zod';

import { zDescription, zLabel } from './common.zod.js';
import {
  AssetFileType,
  DEPRECATED_REQUIRED,
  isReservedSchemaName,
  RESERVED_SCHEMA_PREFIX,
  SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH,
  SCHEMA_FIELD_NAME_MAX_LENGTH,
  SCHEMA_NAME_MAX_LENGTH,
  SCHEMA_NAME_PATTERN,
  SchemaField,
  SchemaFieldKind,
  schemaFieldRangeProblems,
  SchemaType,
} from './schema.model.js';
import { LABEL_MAX_LENGTH, LABEL_MIN_LENGTH } from './text-limit.model.js';

/** Matches a name in one way only: with a `+` at the ends, a long name that breaks it takes minutes to refuse. */
const FIELD_NAME_PATTERN = /^[a-z][a-zA-Z0-9_]*[a-zA-Z0-9]$/;
const RESERVED_FIELD_NAMES = ['_id', '_schema'];

/**
 * A schema's name, one rule for every way one is made (App API create and rename, the push): what a pull reads
 * always pushes again. `SCHEMA_NAME_PATTERN` (`schema.model.ts`) says what it is.
 */
export const zSchemaName = z
  .string()
  .min(2)
  .max(SCHEMA_NAME_MAX_LENGTH)
  .regex(SCHEMA_NAME_PATTERN, 'Schema names start with a letter, then letters, digits, -, _ and ., and end with a letter or digit')
  .refine(name => !isReservedSchemaName(name), {
    message: `Schema names starting with ${RESERVED_SCHEMA_PREFIX} are reserved`,
  });

export const schemaTypeSchema = z.enum(SchemaType);

/**
 * A display name without spaces around it, which nobody sees and the editor refuses. Refused, not trimmed: a push whose
 * code has them would differ from what is stored, and `schema diff` would show it for ever.
 */
const zDisplayName = (max: number) =>
  z
    .string()
    .max(max)
    .refine(it => it.trim() === it, 'Display names have no spaces around');

/** A schema's display name: the push, the App API, the editor and `validate()` take the same. */
export const zSchemaDisplayName = zDisplayName(50);

/** `Deprecatable`: of a schema, a field and an enum's value. */
const deprecatableShape = {
  deprecated: z.boolean().optional(),
  deprecatedDescription: zDescription.optional(),
};

export const schemaBaseSchema = z.object({
  id: zSchemaName,
  type: schemaTypeSchema,
  displayName: zSchemaDisplayName.optional(),
  description: zDescription.optional(),
  // Spaces stay allowed here, so an export made before `zLabel` imports again; the push refuses them.
  labels: z.array(z.string().min(LABEL_MIN_LENGTH).max(LABEL_MAX_LENGTH)).optional(),
  ...deprecatableShape,
});

export const schemaEnumValueSchema = z.object({
  name: z.string(),
  value: z.string(),
  ...deprecatableShape,
});

/** What content stores for an enum value: a letter first, then letters, digits, `-` or `_`, a letter or digit last. */
export const SCHEMA_ENUM_VALUE_PATTERN = /^[a-zA-Z]([a-zA-Z0-9-_]*[a-zA-Z0-9])?$/;

/**
 * An enum value as the App API and the push take it: `name` (what editors see) 1-50 characters without spaces around,
 * `value` (what content stores) 1-50 characters of `SCHEMA_ENUM_VALUE_PATTERN`. Imports take any strings
 * (`schemaEnumValueSchema`), so an export made before these rules imports again.
 */
export const zSchemaEnumValue = z.object({
  name: z
    .string()
    .min(1)
    .max(50)
    .refine(it => it.trim() === it, 'Enum value names have no spaces around'),
  value: z
    .string()
    .min(1)
    .max(50)
    .regex(SCHEMA_ENUM_VALUE_PATTERN, 'Enum values start with a letter, hold letters, digits, - or _, and end with a letter or digit'),
});

/** The issues of an enum's values under `path`: each one against `zSchemaEnumValue`, and a `value` used twice. */
function addEnumValueIssues(ctx: z.RefinementCtx, values: { name: string; value: string }[] | undefined, path: (string | number)[]): void {
  const seen = new Set<string>();
  values?.forEach((it, index) => {
    for (const issue of zSchemaEnumValue.safeParse(it).error?.issues ?? []) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, index, ...issue.path.map(key => (typeof key === 'symbol' ? String(key) : key))],
        message: issue.message,
      });
    }
    if (seen.has(it.value))
      ctx.addIssue({ code: 'custom', path: [...path, index, 'value'], message: `Enum value '${it.value}' is used twice` });
    seen.add(it.value);
  });
}

export const schemaFieldKindSchema = z.enum(SchemaFieldKind);

export const schemaFieldBaseSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(SCHEMA_FIELD_NAME_MAX_LENGTH)
    .regex(FIELD_NAME_PATTERN)
    .refine(name => !name.includes('_i18n_'), { message: 'Field name must not contain _i18n_' })
    .refine(name => !RESERVED_FIELD_NAMES.some(it => it.toLowerCase() === name.toLowerCase()), { message: 'Reserved field name' }),
  kind: schemaFieldKindSchema,
  displayName: zDisplayName(SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH).optional(),
  required: z.boolean().optional(),
  description: zDescription.optional(),
  ...deprecatableShape,
});

// Mirrors SchemaFieldTranslatable: only these kinds carry `translatable`. On REFERENCE/REFERENCES/SCHEMA/SCHEMAS
// it is not part of the schema, so a stray flag is stripped on parse — matching what the schema editor saves.
const schemaFieldTranslatableBaseSchema = schemaFieldBaseSchema.extend({
  translatable: z.boolean().optional(),
});

// Limits may be impossible here: schemaFieldRangeProblems refuses them, in the push and the App API (see zSchemaPush).
const lengthLimitsShape = { minLength: z.number().optional(), maxLength: z.number().optional() };
const entryLimitsShape = { minValues: z.number().optional(), maxValues: z.number().optional() };
const dateLimitsShape = { minDate: z.string().min(1).optional(), maxDate: z.string().min(1).optional() };

export const schemaFieldTextSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.TEXT),
  ...lengthLimitsShape,
});

export const schemaFieldTextareaSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.TEXTAREA),
  ...lengthLimitsShape,
});

export const schemaFieldRichTextSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.RICH_TEXT),
  ...lengthLimitsShape,
});

export const schemaFieldMarkdownSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.MARKDOWN),
  ...lengthLimitsShape,
});

export const schemaFieldNumberSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.NUMBER),
  minValue: z.number().optional(),
  maxValue: z.number().optional(),
});

export const schemaFieldColorSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.COLOR),
});

export const schemaFieldDateSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.DATE),
  ...dateLimitsShape,
});

export const schemaFieldDateTimeSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.DATETIME),
  ...dateLimitsShape,
});

export const schemaFieldBooleanSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.BOOLEAN),
});

export const schemaFieldSchemasSchema = schemaFieldBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.SCHEMAS),
  schemas: z.array(z.string()).optional(),
  ...entryLimitsShape,
});

export const schemaFieldSchemaSchema = schemaFieldBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.SCHEMA),
  schemas: z.array(z.string()).optional(),
});

export const schemaFieldOptionSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.OPTION),
  source: z.string(),
});

export const schemaFieldOptionsSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.OPTIONS),
  source: z.string(),
  ...entryLimitsShape,
});

export const schemaFieldLinkSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.LINK),
});

export const schemaFieldReferenceSchema = schemaFieldBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.REFERENCE),
  path: z.string().optional(),
});

export const schemaFieldReferencesSchema = schemaFieldBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.REFERENCES),
  path: z.string().optional(),
  ...entryLimitsShape,
});

export const assetFileTypeSchema = z.enum(AssetFileType);

export const schemaEnumSchema = schemaBaseSchema.extend({
  type: z.literal(SchemaType.ENUM),
  values: z.array(schemaEnumValueSchema).optional(),
});

export const schemaFieldAssetSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.ASSET),
  fileType: assetFileTypeSchema.optional(),
});

export const schemaFieldAssetsSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.ASSETS),
  fileType: assetFileTypeSchema.optional(),
  ...entryLimitsShape,
});

/** Told apart by `kind`, so that a refused field answers the rule of its kind it breaks, not that no kind fits. */
export const schemaFieldSchema = z.discriminatedUnion(
  'kind',
  [
    schemaFieldTextSchema,
    schemaFieldTextareaSchema,
    schemaFieldRichTextSchema,
    schemaFieldMarkdownSchema,
    schemaFieldNumberSchema,
    schemaFieldColorSchema,
    schemaFieldDateSchema,
    schemaFieldDateTimeSchema,
    schemaFieldBooleanSchema,
    schemaFieldSchemaSchema,
    schemaFieldSchemasSchema,
    schemaFieldOptionSchema,
    schemaFieldOptionsSchema,
    schemaFieldLinkSchema,
    schemaFieldReferenceSchema,
    schemaFieldReferencesSchema,
    schemaFieldAssetSchema,
    schemaFieldAssetsSchema,
  ],
  { error: `Field kind must be one of: ${Object.values(SchemaFieldKind).join(', ')}` },
);

export const schemaComponentSchema = schemaBaseSchema.extend({
  type: z.literal([SchemaType.ROOT, SchemaType.NODE]),
  previewField: z.string().optional(),
  fields: z.array(schemaFieldSchema).optional(),
});

/** Told apart by `type`, as {@link schemaFieldSchema} by `kind`. */
export const schemaSchema = z.discriminatedUnion('type', [schemaComponentSchema, schemaEnumSchema], {
  error: `Schema type must be one of: ${Object.values(SchemaType).join(', ')}`,
});

export const zSchemaExportArraySchema = z.array(schemaSchema);

/** The rules within one field that the push and the App API refuse, and imports take: see zSchemaPush. */
function addFieldIssues(ctx: z.RefinementCtx, field: SchemaField, path: (string | number)[]): void {
  if (field.deprecated && field.required) ctx.addIssue({ code: 'custom', path: [...path, 'required'], message: DEPRECATED_REQUIRED });
  for (const problem of schemaFieldRangeProblems(field)) {
    ctx.addIssue({ code: 'custom', path: [...path, problem.key], message: problem.message });
  }
}

/**
 * A loss as `POST …/losses` answers it (`SchemaChangeLoss`), sent back with the change to accept it; its documents, and
 * any other key, are dropped, so an answer can be sent back as it is.
 */
const zSchemaChangeLoss = z.discriminatedUnion('reason', [
  z.object({
    reason: z.literal(['field-removed', 'kind-changed', 'kind-mismatch', 'untranslated', 'translations-restored', 'source-changed']),
    field: z.string(),
  }),
  z.object({ reason: z.literal('schema-unlisted'), field: z.string(), schema: z.string() }),
  z.object({ reason: z.literal('value-removed'), value: z.string() }),
]);

/**
 * `POST /api/management/v1/spaces/:spaceId/schemas`: creates and updates; schemas left out are kept, but for those of
 * `deleteUnused`. Strict, so the pre-5.0.0 `type` and `dryRun` keys are refused rather than ignored: an older CLI's dry
 * run must never write.
 * Push only: a SCHEMA/SCHEMAS field must allow at least one schema, or the editor can add no block; and a field's
 * range must be one a value can satisfy (`schemaFieldRangeProblems`), and a deprecated one is not required; a label has no spaces (`zLabel`); and an
 * enum's values are valid (`zSchemaEnumValue`), none twice. Imports keep accepting such fields, labels and values, since
 * existing spaces and their exports may already hold them.
 */
export const zSchemaPush = z
  .strictObject({
    schemas: zSchemaExportArraySchema,
    /** What the push may take off the website, as `POST …/schemas/losses` answered it: anything else refuses it. */
    acceptedLosses: z.array(z.object({ id: z.string(), losses: z.array(zSchemaChangeLoss) })).optional(),
    /** Names of schemas the push leaves out, to delete with it. One in use is kept, whatever `acceptedLosses` says. */
    deleteUnused: z.array(z.string()).max(1000).optional(),
  })
  .superRefine((push, ctx) => {
    const pushed = new Set(push.schemas.map(it => it.id));
    push.deleteUnused?.forEach((name, index) => {
      if (pushed.has(name)) ctx.addIssue({ code: 'custom', path: ['deleteUnused', index], message: `Schema '${name}' is in the push` });
    });
    push.schemas.forEach((schema, schemaIndex) => {
      schema.labels?.forEach((label, labelIndex) => {
        if (!zLabel.safeParse(label).success) {
          ctx.addIssue({ code: 'custom', path: ['schemas', schemaIndex, 'labels', labelIndex], message: `Label '${label}' has spaces` });
        }
      });
      if (schema.type === SchemaType.ENUM) addEnumValueIssues(ctx, schema.values, ['schemas', schemaIndex, 'values']);
      if (!('fields' in schema)) return;
      schema.fields?.forEach((field, fieldIndex) => {
        if ((field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) && !field.schemas?.length) {
          ctx.addIssue({
            code: 'custom',
            path: ['schemas', schemaIndex, 'fields', fieldIndex, 'schemas'],
            message: `${field.kind} field '${field.name}' must allow at least one schema`,
          });
        }
        addFieldIssues(ctx, field, ['schemas', schemaIndex, 'fields', fieldIndex]);
      });
    });
  });
export type SchemaPush = z.infer<typeof zSchemaPush>;

// App API requests.

/** `GET /api/app/spaces/:spaceId/schemas?type=`. */
export const zSchemaTypeFilter = z.enum(SchemaType).optional();
export type SchemaTypeFilter = z.infer<typeof zSchemaTypeFilter>;

/** `POST /api/app/spaces/:spaceId/schemas`. */
export const zSchemaCreate = z.strictObject({
  name: zSchemaName,
  type: z.enum(SchemaType),
  displayName: zSchemaDisplayName.optional(),
});
export type SchemaCreate = z.infer<typeof zSchemaCreate>;

/** `PUT …/schemas/:schemaId`: a component's or an enum's settings. */
export const zSchemaUpdate = z
  .strictObject({
    displayName: zSchemaDisplayName.optional(),
    description: zDescription.optional(),
    labels: z.array(zLabel).optional(),
    previewField: z.string().max(200).optional(),
    ...deprecatableShape,
    // The shapes the push and the imports check too; keys a field kind does not have are dropped.
    fields: z.array(schemaFieldSchema).optional(),
    values: z.array(schemaEnumValueSchema).optional(),
    /** What the change may take off the website, as `POST …/losses` answered it: anything else refuses it (409). */
    acceptedLosses: z.array(zSchemaChangeLoss).optional(),
  })
  // Ranges no value can satisfy, a deprecated field that is required, and invalid or repeated enum values are refused here and in the push, not in imports
  // (see zSchemaPush).
  .superRefine((update, ctx) => {
    update.fields?.forEach((field, index) => addFieldIssues(ctx, field, ['fields', index]));
    addEnumValueIssues(ctx, update.values, ['values']);
  });
export type SchemaUpdate = z.infer<typeof zSchemaUpdate>;

/**
 * `POST …/schemas/:schemaId/losses`: the fields, or an enum's values, about to be saved (none: all go), as `zSchemaUpdate`
 * takes them.
 */
export const zSchemaLossCheck = z.strictObject({
  fields: z.array(schemaFieldSchema).optional(),
  values: z.array(schemaEnumValueSchema).optional(),
});
export type SchemaLossCheck = z.infer<typeof zSchemaLossCheck>;

/** `PUT …/schemas/:schemaId/name`. */
export const zSchemaRename = z.strictObject({ name: zSchemaName });
export type SchemaRename = z.infer<typeof zSchemaRename>;
