import type { SchemaLoss, SchemaPushLosses, SchemaUsage, SchemaUsageDocuments } from '@localess/shared';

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

function lossMessage(loss: SchemaLoss): string {
  const where = `${loss.documents.count} ${loss.documents.count === 1 ? 'document' : 'documents'}: ${listed(loss.documents)}`;
  switch (loss.reason) {
    case 'field-removed':
      return `field '${loss.field}' goes, with content in ${where}`;
    case 'kind-changed':
      return `the new kind of field '${loss.field}' can not take the content of ${where}`;
    case 'kind-mismatch':
      return `field '${loss.field}' changes its kind, with values of the old one in ${where}`;
    case 'untranslated':
      return `field '${loss.field}' is no longer translatable, with translations in ${where}`;
    case 'source-changed':
      return `field '${loss.field}' takes its options from another enum, which does not have those chosen in ${where}`;
    case 'schema-unlisted':
      return `field '${loss.field}' no longer allows '${loss.schema}', with blocks in ${where}`;
    case 'value-removed':
      return `value '${loss.value}' goes, chosen in ${where}`;
  }
}

/** One line per loss a write was not told to accept: "Schema 'page': field 'title' goes, with content in 1 document: Home (home)". */
export function lossMessages(losses: SchemaPushLosses[]): string[] {
  return losses.flatMap(({ id, losses: of }) => of.map(it => `Schema '${id}': ${lossMessage(it)}`));
}

/** For schemas a write refers to that went since the service checked them. */
export function lostMessage(lost: string[]): string {
  return `${lost.length === 1 ? 'Schema' : 'Schemas'} ${lost.map(it => `'${it}'`).join(', ')} ${lost.length === 1 ? 'was' : 'were'} renamed or deleted meanwhile`;
}
