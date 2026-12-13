import { z } from 'zod';

import { zLabels } from './common.zod.js';
import {
  AssetFileType,
  isReservedSchemaName,
  SCHEMA_NAME_MAX_LENGTH,
  SCHEMA_NAME_PATTERN,
  SchemaFieldKind,
  SchemaType,
} from './schema.model.js';

const FIELD_NAME_PATTERN = /^[a-z]+[a-zA-Z0-9_]*[a-zA-Z0-9]+$/;
const RESERVED_FIELD_NAMES = ['_id', '_schema'];

/**
 * A schema's name, one rule for every way one is made (App API create and rename, the push, the `.localess.zip`
 * import): an export always imports again. `SCHEMA_NAME_PATTERN` (`schema.model.ts`) says what it is.
 */
export const zSchemaName = z
  .string()
  .min(2)
  .max(SCHEMA_NAME_MAX_LENGTH)
  .regex(SCHEMA_NAME_PATTERN, 'Schema names start with a letter, then letters, digits, -, _ and ., and end with a letter or digit')
  .refine(name => !isReservedSchemaName(name), { message: 'Reserved schema name' });

export const schemaTypeSchema = z.enum(SchemaType);

export const schemaBaseSchema = z.object({
  id: zSchemaName,
  type: schemaTypeSchema,
  displayName: z.string().max(50).optional(),
  description: z.string().max(250).optional(),
  labels: z.array(z.string().min(2).max(50)).optional(),
});

export const schemaEnumValueSchema = z.object({
  name: z.string(),
  value: z.string(),
});

export const schemaFieldKindSchema = z.enum(SchemaFieldKind);

export const schemaFieldBaseSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(30)
    .regex(FIELD_NAME_PATTERN)
    .refine(name => !name.includes('_i18n_'), { message: 'Field name must not contain _i18n_' })
    .refine(name => !RESERVED_FIELD_NAMES.some(it => it.toLowerCase() === name.toLowerCase()), { message: 'Reserved field name' }),
  kind: schemaFieldKindSchema,
  displayName: z.string().max(30).optional(),
  required: z.boolean().optional(),
  description: z.string().max(250).optional(),
  defaultValue: z.string().max(250).optional(),
});

// Mirrors SchemaFieldTranslatable: only these kinds carry `translatable`. On REFERENCE/REFERENCES/SCHEMA/SCHEMAS
// it is not part of the schema, so a stray flag is stripped on parse — matching what the schema editor saves.
const schemaFieldTranslatableBaseSchema = schemaFieldBaseSchema.extend({
  translatable: z.boolean().optional(),
});

export const schemaFieldTextSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.TEXT),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
});

export const schemaFieldTextareaSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.TEXTAREA),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
});

export const schemaFieldRichTextSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.RICH_TEXT),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
});

export const schemaFieldMarkdownSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.MARKDOWN),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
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
});

export const schemaFieldDateTimeSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.DATETIME),
});

export const schemaFieldBooleanSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.BOOLEAN),
});

export const schemaFieldSchemasSchema = schemaFieldBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.SCHEMAS),
  schemas: z.array(z.string()).optional(),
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
  minValues: z.number().optional(),
  maxValues: z.number().optional(),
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
});

export const assetFileTypeSchema = z.enum(AssetFileType);

export const schemaEnumSchema = schemaBaseSchema.extend({
  type: z.literal(SchemaType.ENUM),
  values: z.array(schemaEnumValueSchema).optional(),
});

export const schemaFieldAssetSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.ASSET),
  fileTypes: z.array(assetFileTypeSchema).optional(),
  fileType: assetFileTypeSchema.optional(),
});

export const schemaFieldAssetsSchema = schemaFieldTranslatableBaseSchema.extend({
  kind: z.literal(SchemaFieldKind.ASSETS),
  fileTypes: z.array(assetFileTypeSchema).optional(),
  fileType: assetFileTypeSchema.optional(),
});

export const schemaFieldSchema = z.union([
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
]);

export const schemaComponentSchema = schemaBaseSchema.extend({
  type: z.union([z.literal(SchemaType.ROOT), z.literal(SchemaType.NODE)]),
  previewField: z.string().optional(),
  fields: z.array(schemaFieldSchema).optional(),
});

export const schemaSchema = z.union([schemaComponentSchema, schemaEnumSchema]);

export const zSchemaExportArraySchema = z.array(schemaSchema);

/**
 * `POST /api/management/v1/spaces/:spaceId/schemas`: creates and updates only (schemas left out are kept). Strict, so
 * the pre-5.0.0 `type` and `dryRun` keys are refused rather than ignored: an older CLI's dry run must never write.
 * Push only: a SCHEMA/SCHEMAS field must allow at least one schema, or the editor can add no block. Imports keep
 * accepting such fields, since existing spaces and their exports may already hold them.
 */
export const zSchemaPush = z
  .strictObject({
    schemas: zSchemaExportArraySchema,
  })
  .superRefine((push, ctx) => {
    push.schemas.forEach((schema, schemaIndex) => {
      if (!('fields' in schema)) return;
      schema.fields?.forEach((field, fieldIndex) => {
        if ((field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) && !field.schemas?.length) {
          ctx.addIssue({
            code: 'custom',
            path: ['schemas', schemaIndex, 'fields', fieldIndex, 'schemas'],
            message: `${field.kind} field '${field.name}' must allow at least one schema`,
          });
        }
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
  displayName: z.string().max(200).optional(),
});
export type SchemaCreate = z.infer<typeof zSchemaCreate>;

/** `PUT …/schemas/:schemaId`: a component's or an enum's settings. */
export const zSchemaUpdate = z.strictObject({
  displayName: z.string().max(200).optional(),
  description: z.string().max(2000).optional(),
  labels: zLabels.optional(),
  previewField: z.string().max(200).optional(),
  // The shapes the push and the imports check too; keys a field kind does not have are dropped.
  fields: z.array(schemaFieldSchema).optional(),
  values: z.array(schemaEnumValueSchema).optional(),
});
export type SchemaUpdate = z.infer<typeof zSchemaUpdate>;

/** `PUT …/schemas/:schemaId/name`. */
export const zSchemaRename = z.strictObject({ name: zSchemaName });
export type SchemaRename = z.infer<typeof zSchemaRename>;
