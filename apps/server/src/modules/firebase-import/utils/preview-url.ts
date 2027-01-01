/**
 * The URL of a Visual Editor environment of Localess 4.x with today's placeholders, `{locale}` and `{slug}` (the full
 * slug): the same rewriting as migration `0004`, which an import comes after. What can't be rewritten is kept, with a
 * warning.
 */
export function importedPreviewUrl(url: string, warn: (warning: string) => void): string {
  const named = url.replaceAll('{parentSlug}/{slug}', '{fullSlug}');
  // In 4.x the last part of the full slug alone: nothing opens that part of a path now.
  if (named.includes('{slug}')) warn('{slug} is the full slug now (blog/hello), no longer its last part: check the URL');
  const result = named.replace(/^([^{}]*)\{locale\/\}\{fullSlug\}$/, '$1').replaceAll('{fullSlug}', '{slug}');
  const unknown = [...new Set(result.match(/\{[^{}]*\}/g))].filter(it => it !== '{locale}' && it !== '{slug}');
  if (unknown.length) warn(`no longer known, edit the URL: ${unknown.join(', ')}`);
  return result;
}
