import { AssetFile, AssetUsage } from '@localess/shared';

/** A file, the one that takes its place, and the documents it is in. */
export interface ReplaceDialogContext {
  spaceId: string;
  file: AssetFile;
  replacement: AssetFile;
  usage: AssetUsage;
  /** Whether "Delete … afterwards" starts ticked: the user came to delete the file. */
  remove: boolean;
  /** Where a file is, by folder names (`assetLocation`). */
  locationOf: (parentId: string | undefined) => string;
}

/** Confirmed: whether to delete the file afterwards. */
export interface ReplaceDialogResult {
  remove: boolean;
}
