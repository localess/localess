import { type ContentData, isContentAsset, isContentBlock } from './models/content.model.js';
import { isFieldTranslatable, type Schema, type SchemaField, SchemaFieldKind, SchemaType } from './models/schema.model.js';

/*
 * Locale extraction of a content block, used by the server to build the documents the public API serves and
 * by the editor for the Visual Editor preview. Ported from functions/src/services/content.service.ts.
 */

/**
 * Schema id of a stored block. Blocks saved before `_schema` existed carry it only under the
 * legacy `schema` key, which is read as a fallback and never served.
 */
export function contentSchemaId(content: ContentData): string {
  return content._schema || (content['schema'] as string);
}

/**
 * What `content` itself holds under `key`: not what every object inherits, so that a field may be named `constructor` or
 * `toString`.
 */
export function ownValue(content: ContentData, key: string): unknown {
  return Object.hasOwn(content, key) ? content[key] : undefined;
}

/**
 * Whether `value` is a block `field` holds: its schema is one the field lists (`schemas`) and a NODE of the space.
 * Any other block, one of a schema taken off the list or deleted since, is not served; the editor keeps it, flagged, until removed.
 */
export function isListedBlock(field: SchemaField, value: unknown, schemas: ReadonlyMap<string, Schema>): value is ContentData {
  if (!isContentBlock(value)) return false;
  const schemaId = contentSchemaId(value);
  return (
    (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) &&
    !!field.schemas?.includes(schemaId) &&
    schemas.get(schemaId)?.type === SchemaType.NODE
  );
}

/**
 * Whether `content` holds, at any depth, a block of schema `name` that the editor shows, and so lets remove: one in a
 * `SCHEMA`/`SCHEMAS` field of its holder, listed by it or not (`isListedBlock`), or anywhere in a holder whose own schema
 * was deleted. Not one left under a key the holder's schema has no block field for (a field deleted since): nobody
 * sees it. `content` itself is no block. Without recursion: nothing limits how deep blocks nest.
 */
export function holdsBlockOf(content: ContentData, name: string, schemas: Map<string, Schema>): boolean {
  const holders: ContentData[] = [content];
  for (let holder = holders.pop(); holder; holder = holders.pop()) {
    for (const value of blockValues(holder, schemas)) {
      if (!isContentBlock(value)) continue;
      if (contentSchemaId(value) === name) return true;
      holders.push(value);
    }
  }
  return false;
}

/**
 * The assets `content` uses, by the id it names them with (an imported document may hold a file's old one): in every field
 * the editor shows, of its blocks at any depth too (as `holdsBlockOf`), in each of `locales` (the space's). Not what a
 * deleted field or a removed locale left in the data: nobody sees it, so nobody could take it out. Without recursion.
 */
export function shownAssets(content: ContentData, schemas: Map<string, Schema>, locales: readonly string[]): Set<string> {
  const ids = new Set<string>();
  const holders: ContentData[] = [content];
  for (let holder = holders.pop(); holder; holder = holders.pop()) {
    addAssetIds(fieldValues(holder, schemas, locales), ids);
    holders.push(...blockValues(holder, schemas).filter(isContentBlock));
  }
  return ids;
}

/** The values of `holder` the editor shows that are no blocks: of every other field, its translations included. */
function fieldValues(holder: ContentData, schemas: Map<string, Schema>, locales: readonly string[]): unknown[] {
  const schema = schemas.get(contentSchemaId(holder));
  if (!schema) {
    return Object.values(holder)
      .flat()
      .filter(it => !isContentBlock(it));
  }
  if (schema.type === SchemaType.ENUM) return [];
  return (schema.fields ?? [])
    .filter(it => it.kind !== SchemaFieldKind.SCHEMA && it.kind !== SchemaFieldKind.SCHEMAS)
    .flatMap(field => {
      const translations = isFieldTranslatable(field) ? locales.map(it => `${field.name}_i18n_${it}`) : [];
      return [field.name, ...translations].map(key => ownValue(holder, key));
    });
}

/** An asset's address in a text: a Markdown image, or a link to a file (`…/api/cdn/v1/spaces/<space>/assets/<id>`). */
const ASSET_ADDRESS = /\/assets\/([A-Za-z0-9_-]+)/g;

/** Adds every asset `values` name, at any depth: an asset value (rich text images too) or an address in a text. */
function addAssetIds(values: unknown[], ids: Set<string>): void {
  const open = [...values];
  while (open.length) {
    const value = open.pop();
    if (typeof value === 'string') {
      for (const [, id] of value.matchAll(ASSET_ADDRESS)) ids.add(id);
    } else if (isContentAsset(value)) {
      if (typeof value.uri === 'string' && value.uri) ids.add(value.uri);
    } else if (value && typeof value === 'object') {
      for (const it of Object.values(value)) open.push(it);
    }
  }
}

/** What may be a block among the values of `holder` the editor shows. */
function blockValues(holder: ContentData, schemas: Map<string, Schema>): unknown[] {
  const schema = schemas.get(contentSchemaId(holder));
  if (!schema) return Object.values(holder).flat();
  if (schema.type === SchemaType.ENUM) return [];
  return (schema.fields ?? []).flatMap((field): unknown[] => {
    const value = ownValue(holder, field.name);
    if (field.kind === SchemaFieldKind.SCHEMA) return [value];
    return field.kind === SchemaFieldKind.SCHEMAS && Array.isArray(value) ? value : [];
  });
}

/**
 * The values of the ENUM an `OPTION`/`OPTIONS` field takes its values from. `undefined` for any other field, and when
 * the space has no such ENUM: then nothing says which values are gone, and every value is kept.
 */
function enumValuesOf(field: SchemaField, schemas: ReadonlyMap<string, Schema>): Set<string> | undefined {
  if (field.kind !== SchemaFieldKind.OPTION && field.kind !== SchemaFieldKind.OPTIONS) return undefined;
  const source = schemas.get(field.source);
  return source?.type === SchemaType.ENUM ? new Set((source.values ?? []).map(it => it.value)) : undefined;
}

/**
 * An `OPTION`/`OPTIONS` field's value without the values its ENUM no longer has (deleted, or renamed since): an
 * `OPTION` keeps its value or has none (`undefined`), an `OPTIONS` list keeps the values still listed, and has none
 * when it held only such values. Any other field's value is returned as it is.
 */
export function listedOptionValue(field: SchemaField, value: unknown, schemas: ReadonlyMap<string, Schema>): unknown {
  const values = enumValuesOf(field, schemas);
  if (!values || value === undefined) return value;
  if (field.kind === SchemaFieldKind.OPTION) return typeof value === 'string' && values.has(value) ? value : undefined;
  if (!Array.isArray(value)) return undefined;
  const list: unknown[] = value;
  const kept = list.filter(it => typeof it === 'string' && values.has(it));
  return kept.length === 0 && list.length > 0 ? undefined : kept;
}

/**
 * Whether a `LINK`, `REFERENCE` or `ASSET` field's value points nowhere: an object without a `uri`, as the editor
 * used to save a field nobody filled when another field changed. It is no value: never served, and never stored again.
 */
export function isEmptyPointer(field: SchemaField, value: unknown): boolean {
  if (field.kind !== SchemaFieldKind.LINK && field.kind !== SchemaFieldKind.REFERENCE && field.kind !== SchemaFieldKind.ASSET) return false;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const uri = (value as { uri?: unknown }).uri;
  return typeof uri !== 'string' || uri === '';
}

/**
 * Whether a RICH_TEXT value holds nothing: absent, `''`, or a document of empty paragraphs only, which is what an editor
 * emptied by hand leaves. An image or a rule alone is content.
 */
export function isEmptyRichText(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'object' || Array.isArray(value)) return false;
  const { type, content } = value as { type?: string; content?: { type?: string; content?: unknown[] }[] };
  // A value of another kind, stored before the field was rich text.
  if (type !== 'doc' && !content && Object.keys(value).length) return false;
  return (content ?? []).every(it => it.type === 'paragraph' && !it.content?.length);
}

/** A field's value as served: none for an empty pointer (`isEmptyPointer`), and options only their enum still has. */
export function servedValue(field: SchemaField, value: unknown, schemas: Map<string, Schema>): unknown {
  return isEmptyPointer(field, value) ? undefined : listedOptionValue(field, value, schemas);
}

/**
 * The block as served for `locale`: translatable fields read `{field}_i18n_{locale}`, falling back to `{field}`. A block
 * its field no longer lists (`isListedBlock`) is left out, and so is an option value its ENUM no longer has
 * (`listedOptionValue`), and a link, reference or asset that points nowhere (`isEmptyPointer`): a translation left
 * with none falls back to the default locale's value.
 */
export function extractContent(content: ContentData, schemas: Map<string, Schema>, locale: string): ContentData {
  const schemaId = contentSchemaId(content);
  const extractedContentData: ContentData = {
    _id: content._id,
    _schema: schemaId,
  };
  const schema = schemas.get(schemaId);
  if (schema && (schema.type === SchemaType.ROOT || schema.type === SchemaType.NODE)) {
    for (const field of schema?.fields || []) {
      if (field.kind === SchemaFieldKind.SCHEMA) {
        const fieldContent = ownValue(content, field.name);
        if (isListedBlock(field, fieldContent, schemas)) {
          extractedContentData[field.name] = extractContent(fieldContent, schemas, locale);
        }
      } else if (field.kind === SchemaFieldKind.SCHEMAS) {
        const fieldContent = ownValue(content, field.name);
        if (Array.isArray(fieldContent)) {
          extractedContentData[field.name] = fieldContent
            .filter(it => isListedBlock(field, it, schemas))
            .map(it => extractContent(it, schemas, locale));
        }
      } else {
        let value = isFieldTranslatable(field) ? servedValue(field, ownValue(content, `${field.name}_i18n_${locale}`), schemas) : undefined;
        if (value === undefined) {
          value = servedValue(field, ownValue(content, field.name), schemas);
        }
        extractedContentData[field.name] = value as ContentData[string];
      }
    }
  }
  return extractedContentData;
}
