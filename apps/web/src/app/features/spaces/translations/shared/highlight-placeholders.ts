const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * A translation value as HTML for `[innerHTML]`: the value escaped (it is text anyone with the Translator role wrote,
 * never markup), then each `{{placeholder}}` wrapped in a `<mark>`. A trailing newline is doubled, so the last line
 * keeps its height in a `white-space: pre-wrap` box (the edit backdrop lines up with its textarea).
 */
export function highlightPlaceholders(text: string): string {
  if (!text) return '';
  return text
    .replace(/[&<>"']/g, char => HTML_ESCAPES[char])
    .replace(/\n$/g, '\n\n')
    .replace(/{{[^}]*}}/g, '<mark class="bg-yellow-100 dark:bg-yellow-300">$&</mark>');
}
