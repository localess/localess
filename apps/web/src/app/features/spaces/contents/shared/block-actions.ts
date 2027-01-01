import { copyBlock } from '@core/utils/content-data';
import { ContentData, entryLimits, Schema, SchemaField, SchemaFieldKind, SchemaType } from '@localess/shared';

import { liveCount } from './stale-content';

/** A structure change on one block, offered by the preview toolbar. */
export type BlockAction = 'moveUp' | 'moveDown' | 'duplicate' | 'remove';

/** A block in a list (`SCHEMAS`) field. */
export interface ListBlockLocation {
  parent: ContentData;
  field: string;
  index: number;
}

/** A block in a single (`SCHEMA`) field. */
export interface SingleBlockLocation {
  parent: ContentData;
  field: string;
}

/** Where a block sits in the document: the block that holds it, and the field it's in. */
export type BlockLocation = ListBlockLocation | SingleBlockLocation;

export function isInList(location: BlockLocation): location is ListBlockLocation {
  return 'index' in location;
}

/** Finds the block with `id` below `root`; undefined for `root` itself or an unknown id. */
export function findBlock(root: ContentData, id: string, schemas: ReadonlyMap<string, Schema>): BlockLocation | undefined {
  const queue: ContentData[] = [root];
  for (let node = queue.shift(); node; node = queue.shift()) {
    const schema = schemas.get(node._schema);
    if (!schema || (schema.type !== SchemaType.ROOT && schema.type !== SchemaType.NODE)) continue;
    for (const field of schema.fields || []) {
      const value = node[field.name];
      if (field.kind === SchemaFieldKind.SCHEMA && value) {
        if ((value as ContentData)._id === id) return { parent: node, field: field.name };
        queue.push(value as ContentData);
      } else if (field.kind === SchemaFieldKind.SCHEMAS && Array.isArray(value)) {
        const blocks = value as ContentData[];
        const index = blocks.findIndex(it => it._id === id);
        if (index >= 0) return { parent: node, field: field.name, index };
        queue.push(...blocks);
      }
    }
  }
  return undefined;
}

/**
 * The actions a block allows: one in a single field can only be removed, and one that is deprecated, or in a field that is
 * deprecated or full, gets no copy.
 */
export function blockActions(location: BlockLocation, schemas: ReadonlyMap<string, Schema>): BlockAction[] {
  if (!isInList(location)) return ['remove'];
  const actions: BlockAction[] = [];
  if (location.index > 0) actions.push('moveUp');
  if (location.index < listOf(location).length - 1) actions.push('moveDown');
  const closed = isInDeprecatedField(location, schemas) || isOfDeprecatedSchema(location, schemas);
  if (!closed && fullAt(location, schemas) === undefined) actions.push('duplicate');
  actions.push('remove');
  return actions;
}

/** Whether the field that holds the block is deprecated. */
export function isInDeprecatedField(location: BlockLocation, schemas: ReadonlyMap<string, Schema>): boolean {
  return fieldOf(location, schemas)?.deprecated === true;
}

/** The most blocks the field that holds the block takes, once it holds them; `undefined` while there is room. */
export function fullAt(location: BlockLocation, schemas: ReadonlyMap<string, Schema>): number | undefined {
  const field = fieldOf(location, schemas);
  if (field?.kind !== SchemaFieldKind.SCHEMAS) return undefined;
  const { max } = entryLimits(field, schemas);
  return max !== undefined && liveCount(field, location.parent[location.field], { schemas }) >= max ? max : undefined;
}

function fieldOf(location: BlockLocation, schemas: ReadonlyMap<string, Schema>): SchemaField | undefined {
  const schema = schemas.get(location.parent._schema);
  return schema && schema.type !== SchemaType.ENUM ? schema.fields?.find(it => it.name === location.field) : undefined;
}

/** Whether the block's own schema is deprecated. */
function isOfDeprecatedSchema(location: ListBlockLocation, schemas: ReadonlyMap<string, Schema>): boolean {
  return schemas.get(listOf(location)[location.index]._schema)?.deprecated === true;
}

/** Swaps the block with the one before it; nothing happens for the first block. */
export function moveBlockUp(location: ListBlockLocation): void {
  swap(listOf(location), location.index, location.index - 1);
}

/** Swaps the block with the one after it; nothing happens for the last block. */
export function moveBlockDown(location: ListBlockLocation): void {
  swap(listOf(location), location.index, location.index + 1);
}

/** Inserts a copy of the block, with new ids, right after it. */
export function duplicateBlock(location: ListBlockLocation): void {
  const list = listOf(location);
  list.splice(location.index + 1, 0, copyBlock(list[location.index]));
}

/** Removes the block. Removing the last block of a list removes the field, as an empty list is stored. */
export function removeBlock(location: BlockLocation): void {
  const { parent, field } = location;
  if (!isInList(location)) {
    delete parent[field];
    return;
  }
  const list = listOf(location);
  list.splice(location.index, 1);
  if (list.length === 0) delete parent[field];
}

function listOf(location: ListBlockLocation): ContentData[] {
  return location.parent[location.field] as ContentData[];
}

function swap(list: ContentData[], from: number, to: number): void {
  if (to < 0 || to >= list.length) return;
  [list[from], list[to]] = [list[to], list[from]];
}
