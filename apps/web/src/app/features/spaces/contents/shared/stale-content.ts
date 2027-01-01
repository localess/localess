import {
  ContentData,
  contentSchemaId,
  isContentBlock,
  isListedBlock,
  listedOptionValue,
  Schema,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';

/**
 * What says whether the things a document points to still exist. `documentExists` and `assetExists` are left out
 * while their lists have not arrived: then no reference, link or asset counts as deleted.
 */
export interface StaleTargets {
  /** Every schema of the space, by name. */
  schemas: ReadonlyMap<string, Schema>;
  /** Whether a document of this id exists (a folder is not one). */
  documentExists?: (id: string) => boolean;
  /** Whether a file of this id exists. */
  assetExists?: (id: string) => boolean;
}

/**
 * Why a stored value points to nothing the space still has:
 * - `schema-deleted`: a block whose schema was deleted;
 * - `schema-unlisted`: a block whose schema still exists, but its field no longer lists it;
 * - `option-removed`: an option value its ENUM no longer has;
 * - `document-deleted`: a reference, or a link to a document, whose document was deleted;
 * - `asset-deleted`: an asset whose file was deleted.
 */
export type StaleReason = 'schema-deleted' | 'schema-unlisted' | 'option-removed' | 'document-deleted' | 'asset-deleted';

/** One stored value that points to something deleted (`StaleReason`). */
export interface StaleValue {
  /** The `_id` of the block that holds the field. */
  contentId: string;
  fieldName: string;
  /** The key the value is stored under: the field's name, or `{field}_i18n_{locale}`. */
  key: string;
  reason: StaleReason;
  /** What is gone: the schema's name, the option value, or the document's or file's id. */
  target: string;
}

/** Why `block` can't be a block of `field` (`isListedBlock`), or `undefined` when it can. */
export function staleBlockReason(
  field: SchemaField,
  block: ContentData,
  schemas: ReadonlyMap<string, Schema>,
): 'schema-deleted' | 'schema-unlisted' | undefined {
  if (isListedBlock(field, block, schemas)) return undefined;
  return schemas.has(contentSchemaId(block)) ? 'schema-unlisted' : 'schema-deleted';
}

/** Why one pointer (a `LINK`, `REFERENCE` or `ASSET` value, or an item of a list of them) points to something deleted. */
function stalePointerReason(field: SchemaField, value: unknown, targets: StaleTargets): 'document-deleted' | 'asset-deleted' | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { uri, type } = value as { uri?: unknown; type?: unknown };
  if (typeof uri !== 'string' || uri === '') return undefined;
  switch (field.kind) {
    case SchemaFieldKind.LINK:
      return type === 'content' && targets.documentExists && !targets.documentExists(uri) ? 'document-deleted' : undefined;
    case SchemaFieldKind.REFERENCE:
    case SchemaFieldKind.REFERENCES:
      return targets.documentExists && !targets.documentExists(uri) ? 'document-deleted' : undefined;
    case SchemaFieldKind.ASSET:
    case SchemaFieldKind.ASSETS:
      return targets.assetExists && !targets.assetExists(uri) ? 'asset-deleted' : undefined;
    default:
      return undefined;
  }
}

/** The stale parts of one stored value of `field` (`StaleReason` and what is gone), in the order they are stored. */
export function staleParts(field: SchemaField, value: unknown, targets: StaleTargets): { reason: StaleReason; target: string }[] {
  if (value === undefined || value === null) return [];
  switch (field.kind) {
    case SchemaFieldKind.OPTION:
    case SchemaFieldKind.OPTIONS: {
      const kept = listedOptionValue(field, value, targets.schemas);
      const stored: unknown[] = Array.isArray(value) ? value : [value];
      const keptSet = new Set(Array.isArray(kept) ? kept : kept === undefined ? [] : [kept]);
      return stored.filter(it => !keptSet.has(it)).map(it => ({ reason: 'option-removed', target: String(it) }));
    }
    case SchemaFieldKind.LINK:
    case SchemaFieldKind.REFERENCE:
    case SchemaFieldKind.ASSET: {
      const reason = stalePointerReason(field, value, targets);
      return reason ? [{ reason, target: (value as { uri: string }).uri }] : [];
    }
    case SchemaFieldKind.REFERENCES:
    case SchemaFieldKind.ASSETS: {
      if (!Array.isArray(value)) return [];
      return value.flatMap(it => {
        const reason = stalePointerReason(field, it, targets);
        return reason ? [{ reason, target: (it as { uri: string }).uri }] : [];
      });
    }
    case SchemaFieldKind.SCHEMA:
    case SchemaFieldKind.SCHEMAS: {
      const blocks: unknown[] = Array.isArray(value) ? value : [value];
      return blocks.flatMap(it => {
        if (!isContentBlock(it)) return [];
        const reason = staleBlockReason(field, it, targets.schemas);
        return reason ? [{ reason, target: contentSchemaId(it) }] : [];
      });
    }
    default:
      return [];
  }
}

/**
 * A stored value of `field` without its stale parts (`staleParts`), as `required` sees it: a single value that is stale
 * is no value (`undefined`), and a list keeps its other items, or is `[]` when none is left.
 */
export function liveValue(field: SchemaField, value: unknown, targets: StaleTargets): unknown {
  if (value === undefined || value === null) return value;
  switch (field.kind) {
    case SchemaFieldKind.OPTION:
    case SchemaFieldKind.OPTIONS: {
      const kept = listedOptionValue(field, value, targets.schemas);
      return field.kind === SchemaFieldKind.OPTIONS && kept === undefined ? [] : kept;
    }
    case SchemaFieldKind.LINK:
    case SchemaFieldKind.REFERENCE:
    case SchemaFieldKind.ASSET:
      return stalePointerReason(field, value, targets) ? undefined : value;
    case SchemaFieldKind.REFERENCES:
    case SchemaFieldKind.ASSETS:
      return Array.isArray(value) ? value.filter(it => !stalePointerReason(field, it, targets)) : value;
    case SchemaFieldKind.SCHEMA:
      return isContentBlock(value) && !staleBlockReason(field, value, targets.schemas) ? value : undefined;
    case SchemaFieldKind.SCHEMAS:
      return Array.isArray(value) ? value.filter(it => isContentBlock(it) && !staleBlockReason(field, it, targets.schemas)) : value;
    default:
      return value;
  }
}

/** How many entries of a list field count for its limits: those that are not stale (`liveValue`). */
export function liveCount(field: SchemaField, value: unknown, targets: StaleTargets): number {
  const live = liveValue(field, value, targets);
  return Array.isArray(live) ? live.length : 0;
}

/**
 * Every stored value of `content` that points to something deleted (`StaleValue`), in every locale and in every block
 * its field still lists. A stale block counts once: what it holds is not looked into.
 */
export function findStaleValues(content: ContentData, targets: StaleTargets): StaleValue[] {
  const schema = targets.schemas.get(contentSchemaId(content));
  if (!schema || (schema.type !== SchemaType.ROOT && schema.type !== SchemaType.NODE)) return [];
  const found: StaleValue[] = [];
  for (const field of schema.fields ?? []) {
    for (const key of Object.keys(content)) {
      if (key !== field.name && !key.startsWith(`${field.name}_i18n_`)) continue;
      for (const part of staleParts(field, content[key], targets)) {
        found.push({ contentId: content._id, fieldName: field.name, key, ...part });
      }
    }
    const value = content[field.name];
    if (field.kind === SchemaFieldKind.SCHEMA || field.kind === SchemaFieldKind.SCHEMAS) {
      const blocks: unknown[] = Array.isArray(value) ? value : [value];
      for (const it of blocks) {
        if (isListedBlock(field, it, targets.schemas)) found.push(...findStaleValues(it, targets));
      }
    }
  }
  return found;
}
