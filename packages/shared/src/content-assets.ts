import { blockValues, contentSchemaId, ownValue } from './content.js';
import { type ContentAsset, type ContentData, isContentAsset, isContentBlock } from './models/content.model.js';
import { isFieldTranslatable, type Schema, type SchemaField, SchemaFieldKind, SchemaType } from './models/schema.model.js';

/*
 * The assets a document names: by an asset value (a field's, or a rich text image's) or by a file's address in a text
 * (Markdown, a link). What the editor shows of them is a use: such a file is not deleted.
 */

/** An asset's address in a text: a Markdown image, or a link to a file (`…/api/cdn/v1/spaces/<space>/assets/<id>`). */
const ASSET_ADDRESS = /\/assets\/([A-Za-z0-9_-]+)/g;

/**
 * Every asset id in `value`, at any depth, shown by the editor or not. `address`: what counts as an address in a text, the
 * id its first group.
 */
export function assetIdsIn(value: unknown, address = ASSET_ADDRESS): Set<string> {
  const ids = new Set<string>();
  const open = [value];
  while (open.length) {
    const it = open.pop();
    if (typeof it === 'string') {
      for (const [, id] of it.matchAll(address)) ids.add(id);
    } else if (isContentAsset(it)) {
      if (typeof it.uri === 'string' && it.uri) ids.add(it.uri);
    } else if (it && typeof it === 'object') {
      for (const inner of Object.values(it)) open.push(inner);
    }
  }
  return ids;
}

/**
 * The assets `content` uses, by the id it names them with (an imported document may hold a file's old one), and a field
 * showing each: in every field the editor shows, of its blocks at any depth too (as `holdsBlockOf`), in each of `locales`
 * (the space's). Not what a deleted field or a removed locale left in the data: nobody sees it, so nobody could take it
 * out. `undefined` for the field where the schema is gone. Without recursion: nothing limits how deep blocks nest.
 */
export function shownAssets(
  content: ContentData,
  schemas: Map<string, Schema>,
  locales: readonly string[],
  address?: RegExp,
): Map<string, SchemaField | undefined> {
  const found = new Map<string, SchemaField | undefined>();
  const holders: ContentData[] = [content];
  for (let holder = holders.pop(); holder; holder = holders.pop()) {
    for (const [value, field] of fieldValues(holder, schemas, locales))
      for (const id of assetIdsIn(value, address)) if (!found.has(id)) found.set(id, field);
    holders.push(...blockValues(holder, schemas).filter(isContentBlock));
  }
  return found;
}

/** The values of `holder` the editor shows that are no blocks: of every other field, its translations included. */
function fieldValues(holder: ContentData, schemas: Map<string, Schema>, locales: readonly string[]): [unknown, SchemaField | undefined][] {
  const schema = schemas.get(contentSchemaId(holder));
  if (!schema) {
    return Object.values(holder)
      .flat()
      .filter(it => !isContentBlock(it))
      .map(it => [it, undefined]);
  }
  if (schema.type === SchemaType.ENUM) return [];
  return (schema.fields ?? [])
    .filter(it => it.kind !== SchemaFieldKind.SCHEMA && it.kind !== SchemaFieldKind.SCHEMAS)
    .flatMap(field => {
      const translations = isFieldTranslatable(field) ? locales.map(it => `${field.name}_i18n_${it}`) : [];
      return [field.name, ...translations].map((key): [unknown, SchemaField] => [ownValue(holder, key), field]);
    });
}

/** One file in the place of another (`replaceAsset`). */
export interface AssetReplacement {
  /** Whether an id names the file replaced. */
  replaces: (id: string) => boolean;
  /** The id of the file in its place, and whether an id in the data names it already. */
  id: string;
  isReplacement: (id: string) => boolean;
  /** The alt text of the file replaced, and of the one in its place. */
  altBefore?: string | null;
  alt?: string | null;
}

/**
 * `value` with one file in the place of another wherever it is named, shown by the editor or not; the keys keep their
 * order. An image's alt text that is the replaced file's becomes the new one's (none, if it has none); one written for the
 * document stays. A list that holds both files keeps the new one once, where the first of them was.
 */
export function replaceAsset<T>(value: T, by: AssetReplacement): T {
  const image = by.altBefore ? markdownImage(by.altBefore) : undefined;
  const root = { value };
  // Copies still to go through. Without recursion: nothing limits how deep blocks nest.
  const open: Record<string, unknown>[] = [root];
  for (let holder = open.pop(); holder; holder = open.pop()) {
    for (const [key, it] of Object.entries(holder)) {
      if (typeof it === 'string') holder[key] = replacedText(it, by, image);
      else if (isContentAsset(it)) holder[key] = by.replaces(it.uri) ? { ...it, uri: by.id } : it;
      else if (it && typeof it === 'object') {
        const copy = Array.isArray(it) ? replacedList(it, by) : replacedAlt(it, by);
        holder[key] = copy;
        open.push(copy as Record<string, unknown>);
      }
    }
  }
  return root.value;
}

/** `image`: a Markdown image with the replaced file's alt text. */
function replacedText(text: string, by: AssetReplacement, image: RegExp | undefined): string {
  const withAlt = image
    ? text.replace(image, (it, address: string) => (namesReplaced(address, by) ? `![${imageText(by.alt ?? '')}](${address}` : it))
    : text;
  return withAlt.replace(ASSET_ADDRESS, (address, id: string) => (by.replaces(id) ? `/assets/${by.id}` : address));
}

/** A copy of `value`; of a rich text image with the replaced file and its alt text, with the new one's. */
function replacedAlt(value: object, by: AssetReplacement): object {
  if (!by.altBefore || !isImageNode(value) || !by.replaces(value.attrs.asset.uri) || value.attrs.alt !== by.altBefore) return { ...value };
  return { ...value, attrs: { ...value.attrs, alt: by.alt || null } };
}

/** A copy of `list` without the entries that would show the new file again, when it holds the replaced one. */
function replacedList(list: unknown[], by: AssetReplacement): unknown[] {
  if (!list.some(it => isContentAsset(it) && by.replaces(it.uri))) return [...list];
  let found = false;
  return list.filter(it => {
    if (!isContentAsset(it) || !(by.replaces(it.uri) || by.isReplacement(it.uri))) return true;
    const first = !found;
    found = true;
    return first;
  });
}

/** A rich text image, not a block that happens to have fields of these names. */
function isImageNode(value: object): value is { type: 'image'; attrs: { asset: ContentAsset; alt?: unknown } } {
  const { type, attrs } = value as { type?: unknown; attrs?: unknown };
  return (
    type === 'image' &&
    !!attrs &&
    typeof attrs === 'object' &&
    !('_schema' in value) &&
    isContentAsset((attrs as { asset?: unknown }).asset)
  );
}

function namesReplaced(address: string, by: AssetReplacement): boolean {
  return [...address.matchAll(ASSET_ADDRESS)].some(([, id]) => by.replaces(id));
}

/**
 * A Markdown image with this alt text, up to the end of its address (group 1). The alt text is part of the pattern, so any
 * text is read once: a pattern for every image takes minutes on a long text of unclosed ones.
 */
function markdownImage(alt: string): RegExp {
  const text = imageText(alt)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/ /g, '\\s+');
  return new RegExp(`!\\[${text}\\]\\(([^()\\s]*)`, 'g');
}

/** `alt` between the brackets of a Markdown image, as the editor writes it, on one line. */
const imageText = (alt: string): string => alt.replace(/[[\]]/g, '\\$&').replace(/\s+/g, ' ');
