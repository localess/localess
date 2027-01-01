/**
 * The messages of content writes the service and the repository refuse: the service checks what it read, the
 * repository the same rules again under the contents lock (another write may have changed them since).
 */
export const contentErrors = {
  noSchema: (schema: string | undefined): string => `No root schema '${schema ?? ''}' in the space`,
  deprecatedSchema: (schema: string | undefined): string => `Schema '${schema ?? ''}' is deprecated: no new documents of it`,
  noParent: 'No such folder',
  taken: (path: string): string => `'${path}' is already used`,
  intoItself: 'A folder cannot be moved into itself',
  goneFiles: (fields: string[]): string => {
    const named = fields.filter(it => it).map(it => `'${it}'`);
    return `${named.length ? `${named.join(', ')}: the` : 'A'} file was deleted meanwhile. Remove it or pick another one, then save again`;
  },
  notDocument: 'Only documents have data',
  cloneNotDocument: 'Only documents can be cloned',
};
