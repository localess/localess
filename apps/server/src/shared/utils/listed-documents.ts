/** The documents a 409 names: "Home (home), News (news) and 1 more". */
export function listedDocuments({ count, first }: { count: number; first: { name: string; fullSlug: string }[] }): string {
  const more = count > first.length ? ` and ${count - first.length} more` : '';
  return `${first.map(it => `${it.name} (${it.fullSlug})`).join(', ')}${more}`;
}
