/**
 * Escaping for the markdown the WYSIWYG mode writes.
 *
 * TipTap escapes the inline delimiters in text (`*`, `_`, `` ` ``, `[`, `]`, `~`, `\`) and nothing
 * else, so a line that starts like a list, a link address with a space, or a pipe in a table cell
 * came back as something different the next time the markdown was read.
 */

/** Whether every `(` in a link address has its `)`, which markdown needs to find the end of the link. */
function hasBalancedParentheses(value: string): boolean {
  let depth = 0;
  for (const character of value) {
    if (character === '(') depth++;
    if (character === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/** The part between the parentheses of a link or an image: the address and the optional title. */
export function linkTarget(href: string, title?: string | null): string {
  const isPlain = href ? /^[^\s<>\\]+$/.test(href) && hasBalancedParentheses(href) : !title;
  const address = isPlain ? href : `<${href.replace(/[<>\\]/g, '\\$&')}>`;
  return title ? `${address} "${title.replace(/["\\]/g, '\\$&')}"` : address;
}

/** The text of an image. The parser keeps it as it was typed, except for escaped brackets. */
export function imageText(alt: string): string {
  return alt.replace(/[[\]]/g, '\\$&');
}

/** A code span, with a fence that is longer than any run of backticks inside it. */
export function codeSpan(code: string): string {
  const longestRun = Math.max(0, ...(code.match(/`+/g) ?? []).map(run => run.length));
  const fence = '`'.repeat(longestRun + 1);
  const padding = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
  return `${fence}${padding}${code}${padding}${fence}`;
}

/** Pipes of a table cell, code spans included: there, too, a bare pipe starts the next cell. */
export function escapePipes(cell: string): string {
  return cell.replace(/\|/g, '\\|');
}

/** Lines of a paragraph that would start a heading, a list, a rule or a table, or make a heading of the line above. */
export function escapeLineStarts(paragraph: string): string {
  return paragraph
    .split('\n')
    .map(line =>
      line
        .replace(/^(\s*)(#{1,6}(?:\s|$)|[-+](?:\s|$)|=+\s*$)/, '$1\\$2')
        .replace(/^(\s*\d{1,9})([.)](?:\s|$))/, '$1\\$2')
        .replace(/^(\s*)(?=[\s|:-]*-)([|:-][\s|:-]*)$/, '$1\\$2'),
    )
    .join('\n');
}

/** A heading that ends in `#`, which markdown would drop as the closing part of the heading. */
export function escapeHeadingEnd(heading: string): string {
  return heading.replace(/(\s)(#+\s*)$/, '$1\\$2');
}
