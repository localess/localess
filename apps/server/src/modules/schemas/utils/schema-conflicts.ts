import type { SchemaUsage, SchemaUsageDocuments } from '@localess/shared';

/**
 * The 409 messages of schema writes, shared by the service (its checks) and the repository (the same checks again
 * under the row lock, for what changed between the service's read and the write).
 */

/** "Home (home), News (news) and 1 more". */
function listed({ count, first }: SchemaUsageDocuments): string {
  const more = count > first.length ? ` and ${count - first.length} more` : '';
  return `${first.map(it => `${it.name} (${it.fullSlug})`).join(', ')}${more}`;
}

/** "Schema 'card' is in use: referenced by 'page' field 'items'; blocks in 6 documents: Home (home), … and 1 more". */
export function inUseMessage(name: string, usage: SchemaUsage): string {
  const parts: string[] = [];
  if (usage.fields.length) parts.push(`referenced by ${usage.fields.map(it => `'${it.schema}' field '${it.field}'`).join(', ')}`);
  const { contents, blocks } = usage;
  if (contents.count) parts.push(`used by ${contents.count} ${contents.count === 1 ? 'content' : 'contents'}: ${listed(contents)}`);
  if (blocks.count) parts.push(`blocks in ${blocks.count} ${blocks.count === 1 ? 'document' : 'documents'}: ${listed(blocks)}`);
  return `Schema '${name}' is in use: ${parts.join('; ')}`;
}

/** For schemas a write refers to that went since the service checked them. */
export function lostMessage(lost: string[]): string {
  return `${lost.length === 1 ? 'Schema' : 'Schemas'} ${lost.map(it => `'${it}'`).join(', ')} ${lost.length === 1 ? 'was' : 'were'} renamed or deleted meanwhile`;
}
