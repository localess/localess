import { Deprecatable, SchemaDeprecationUsage, SchemaType } from '@localess/shared';

const documentsLeft = (count: number) => `${count} ${count === 1 ? 'document' : 'documents'} left`;
const UNUSED = 'Not used any more, can be deleted';

/** What a deprecated field or value still waits for before it can be deleted, as its badges say it. */
export function valueLeft(documents: number): string {
  return documents ? documentsLeft(documents) : UNUSED;
}

/**
 * What a deprecated schema still waits for before it can be deleted, one badge each: its documents, then the fields that
 * name it.
 */
export function schemaLeft(type: SchemaType, { documents, fields }: SchemaDeprecationUsage): string[] {
  if (!documents && !fields) return [UNUSED];
  const left: string[] = [];
  if (type !== SchemaType.ENUM) left.push(documents ? documentsLeft(documents) : 'No documents left');
  if (fields) left.push(`${type === SchemaType.ENUM ? 'Used by' : 'Allowed in'} ${fields} ${fields === 1 ? 'field' : 'fields'}`);
  return left;
}

/**
 * What to send of a schema, a field or an enum's value: nothing about deprecation when it is not deprecated, the message
 * typed before the switch went off included.
 */
export function withoutIdleDeprecation<T extends Deprecatable>(it: T): T {
  if (it.deprecated) return it;
  const kept = { ...it };
  delete kept.deprecated;
  delete kept.deprecatedDescription;
  return kept;
}
