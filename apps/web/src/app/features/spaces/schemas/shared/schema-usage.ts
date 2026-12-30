import { isSchemaInUse, SchemaUsage, SchemaUsageDocuments } from '@localess/shared';

/** The first documents, one per line, and how many more. */
function documentLines({ count, first }: SchemaUsageDocuments): string[] {
  const lines = first.map(it => `• ${it.name} (${it.fullSlug})`);
  return count > first.length ? [...lines, `• and ${count - first.length} more`] : lines;
}

/**
 * Where a schema is in use, one item per line (for `whitespace-pre-wrap` text): the fields of other schemas that refer
 * to it, then the contents using it and the documents holding its blocks (the first five, and how many more). `undefined` when nothing uses it.
 */
export function describeSchemaUsage(usage: SchemaUsage): string | undefined {
  if (!isSchemaInUse(usage)) return undefined;
  const lines: string[] = [];
  if (usage.fields.length) {
    lines.push('Referenced by the fields:', ...usage.fields.map(it => `• ${it.schema} › ${it.field}`));
  }
  const { contents, blocks } = usage;
  if (contents.count) lines.push(`Used by ${contents.count} ${contents.count === 1 ? 'content' : 'contents'}:`, ...documentLines(contents));
  if (blocks.count) lines.push(`Blocks in ${blocks.count} ${blocks.count === 1 ? 'document' : 'documents'}:`, ...documentLines(blocks));
  return lines.join('\n');
}
