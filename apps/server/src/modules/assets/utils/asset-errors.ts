import type { AssetUsage } from '@localess/shared';

import { listedDocuments } from '../../../shared/utils/listed-documents.js';

/**
 * The messages of asset writes the service and the repository refuse: the service checks what it read, the repository
 * the same rules again under the assets lock (another write may have changed them since).
 */
export const assetErrors = {
  noFolder: 'No such folder',
  intoItself: 'A folder cannot be moved into itself',
  altOnFolder: 'Only files have alt text',
  noName: 'The file needs a name',
  replaceFolder: 'Only a file is replaced',
  noReplacement: 'No such file to replace it with',
  replaceItself: 'A file cannot be replaced with itself',
  otherKind: 'A file is replaced with one of the same kind: an image with an image',
  notMissingFile: 'Only a file asset without its file takes one: upload a new asset to change a file',
};

/**
 * "Asset 'hero.png' is in use by 6 documents: Home (home), … and 1 more"; a folder: "Folder 'Photos' holds 2 files
 * (a.png, b.png) in use by 1 document: Home (home)".
 */
export function inUseMessage(asset: { kind: string; name: string; extension: string | null }, { documents, files }: AssetUsage): string {
  const by = `in use by ${documents.count} ${documents.count === 1 ? 'document' : 'documents'}: ${listedDocuments(documents)}`;
  if (asset.kind === 'file') return `Asset '${asset.name}${asset.extension ?? ''}' is ${by}`;
  const more = files.count > files.first.length ? ` and ${files.count - files.first.length} more` : '';
  const names = `${files.first.map(it => `${it.name}${it.extension}`).join(', ')}${more}`;
  return `Folder '${asset.name}' holds ${files.count} ${files.count === 1 ? 'file' : 'files'} (${names}) ${by}`;
}
