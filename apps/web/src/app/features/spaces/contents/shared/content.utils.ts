import {
  CONTENT_DEFAULT_LOCALE,
  ContentData,
  contentSchemaId,
  isContentBlock,
  isEmptyPointer,
  isEmptyRichText,
  isFieldTranslatable,
  isSchemaArray,
  Schema,
  SchemaComponent,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { generateHTML, generateJSON, JSONContent } from '@tiptap/core';

import { createRichTextExtensions } from './rich-text-editor/rich-text-extensions';
import { TranslatableField } from './translatable-field.model';

// Pure functions over document content. Code that builds forms stays in ContentHelperService.

/**
 * The text characters of a RICH_TEXT value, what its `minLength`/`maxLength` count: the text of a TipTap document, or the
 * length of a plain string (a value from before the field was rich text).
 */
export function richTextLength(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (typeof value !== 'object' || value === null) return 0;
  const node = value as JSONContent;
  return (typeof node.text === 'string' ? node.text.length : 0) + (node.content ?? []).reduce((sum, it) => sum + richTextLength(it), 0);
}

/** Whether `data` stores anything under `field`, in any locale, served or not: an emptied field is none. */
export function hasStoredValue(data: ContentData, field: SchemaField): boolean {
  const localised = `${field.name}_i18n_`;
  return Object.keys(data).some(key => {
    if (key !== field.name && !key.startsWith(localised)) return false;
    const value: unknown = data[key];
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return false;
    return !isEmptyPointer(field, value) && !(field.kind === SchemaFieldKind.RICH_TEXT && isEmptyRichText(value));
  });
}

/** Whether a TipTap document carries any text worth translating. */
function hasTranslatableText(node: JSONContent): boolean {
  if (typeof node.text === 'string' && node.text.trim() !== '') return true;
  return (node.content ?? []).some(hasTranslatableText);
}

/**
 * Whether a stored field value has nothing to translate.
 *
 * Covers the three shapes a value arrives in: absent, a string, or a TipTap document. Whitespace
 * counts as nothing - sending `"   "` to a provider costs a request and returns whitespace - and
 * so does a document whose only content is empty paragraphs or an image.
 */
function isBlankValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (typeof value === 'object') return !hasTranslatableText(value as JSONContent);
  return false;
}

/** Field kinds whose value is text a translation provider can handle. */
const TRANSLATABLE_KINDS = new Set<SchemaFieldKind>([
  SchemaFieldKind.TEXT,
  SchemaFieldKind.TEXTAREA,
  SchemaFieldKind.MARKDOWN,
  SchemaFieldKind.RICH_TEXT,
]);

/**
 * Extract Schema Content based on locale
 * @param data
 * @param schema
 * @param locale
 * @param full
 */
export function extractSchemaContent(data: ContentData, schema: SchemaComponent, locale: string, full: boolean): Record<string, any> {
  //console.group('extractSchemaContent')
  //console.log('data',data)
  const isDefaultLocale = locale === CONTENT_DEFAULT_LOCALE.id;
  const result: Record<string, any> = {};
  schema.fields
    ?.filter(it => full || ![SchemaFieldKind.SCHEMA, SchemaFieldKind.SCHEMAS].includes(it.kind))
    ?.forEach(field => {
      //console.log('field', field)
      let value;
      if (isFieldTranslatable(field) && !isDefaultLocale) {
        // Extract Locale specific values
        value = data[`${field.name}_i18n_${locale}`];
      } else {
        // Extract not translatable values or Default Locale
        value = data[field.name];
      }
      if (value !== undefined) {
        if (isSchemaArray(field)) {
          if (Array.isArray(value)) {
            result[field.name] = value;
          }
        } else {
          if (!Array.isArray(value)) {
            result[field.name] = value;
          }
        }
      }
    });
  //console.log('result',result)
  //console.groupEnd()
  return result;
}

/**
 * Deletes from `data`, in place, the translations of the fields that are not translatable (any more), in every block of a
 * known schema: nobody sees them, and they would come back the day the field is translatable again. Run on Save.
 */
export function dropIdleTranslations(data: ContentData, schemas: ReadonlyMap<string, Schema>): void {
  const blocks: ContentData[] = [data];
  for (let block = blocks.pop(); block; block = blocks.pop()) {
    const schema = schemas.get(contentSchemaId(block));
    if (!schema || schema.type === SchemaType.ENUM) continue;
    for (const field of schema.fields ?? []) {
      if (!isFieldTranslatable(field)) {
        for (const key of Object.keys(block)) if (key.startsWith(`${field.name}_i18n_`)) delete block[key];
      }
      if (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) {
        const value: unknown = block[field.name];
        for (const it of Array.isArray(value) ? (value as unknown[]) : [value]) if (isContentBlock(it)) blocks.push(it);
      }
    }
  }
}

/**
 * Collect every field a whole-document translation should fill.
 *
 * Traverses the document by schema (Schema and Schemas fields into their blocks), reading the raw
 * locale-suffixed keys off each node rather than going through `extractSchemaContent`, because
 * it needs both the source value and whether the target is still empty.
 *
 * RICH_TEXT is serialized to HTML - the only shape a provider can translate without flattening
 * the document - and parsed back on apply. Everything else travels as plain text.
 *
 * A deprecated field is left out, and the blocks in it: its content is being moved elsewhere.
 *
 * Each entry carries its own `apply` closure, so the caller writes results back without parsing
 * ids or walking the tree a second time.
 * @param data root content node; the returned closures mutate it in place
 * @param schemas every schema in the space
 * @param sourceLocaleId locale to translate from
 * @param targetLocaleId locale to translate into
 * @param options `overwrite` includes targets that already have a value
 */
export function collectTranslatableFields(
  data: ContentData,
  schemas: Schema[],
  sourceLocaleId: string,
  targetLocaleId: string,
  options: { overwrite?: boolean } = {},
): TranslatableField[] {
  const fields: TranslatableField[] = [];
  const schemasByName = new Map<string, Schema>(schemas.map(it => [it.name, it]));
  const richTextExtensions = createRichTextExtensions();
  const contentIteration = [data];
  let selectedContent = contentIteration.pop();

  while (selectedContent) {
    const node = selectedContent;
    const schema = schemasByName.get(node._schema);
    if (schema && (schema.type === SchemaType.ROOT || schema.type === SchemaType.NODE)) {
      for (const field of (schema as SchemaComponent).fields || []) {
        if (field.deprecated) continue;
        if (field.kind === SchemaFieldKind.SCHEMA) {
          const child: ContentData | undefined = node[field.name] as ContentData | undefined;
          if (child) contentIteration.push(child);
          continue;
        }
        if (field.kind === SchemaFieldKind.SCHEMAS) {
          const children: ContentData[] | undefined = node[field.name] as ContentData[] | undefined;
          children?.forEach(it => contentIteration.push(it));
          continue;
        }
        if (!isFieldTranslatable(field)) continue;
        if (!TRANSLATABLE_KINDS.has(field.kind)) continue;

        // The default locale's value lives under the bare field name; every other locale is
        // suffixed. That holds for whichever end of the translation it is on.
        const sourceKey = sourceLocaleId === CONTENT_DEFAULT_LOCALE.id ? field.name : `${field.name}_i18n_${sourceLocaleId}`;
        const targetKey = targetLocaleId === CONTENT_DEFAULT_LOCALE.id ? field.name : `${field.name}_i18n_${targetLocaleId}`;
        const sourceValue = node[sourceKey];
        if (isBlankValue(sourceValue)) continue;
        if (!options.overwrite && !isBlankValue(node[targetKey])) continue;

        if (field.kind === SchemaFieldKind.RICH_TEXT) {
          // A field written through the API can hold a plain string rather than a document.
          const html = typeof sourceValue === 'string' ? sourceValue : generateHTML(sourceValue as JSONContent, richTextExtensions);
          fields.push({
            id: `${node._id}.${field.name}`,
            content: html,
            format: 'html',
            apply: translated => (node[targetKey] = generateJSON(translated, richTextExtensions)),
          });
        } else {
          fields.push({
            id: `${node._id}.${field.name}`,
            content: String(sourceValue),
            format: 'text',
            apply: translated => (node[targetKey] = translated),
          });
        }
      }
    }
    selectedContent = contentIteration.pop();
  }

  return fields;
}
