import { Asset, AssetUsage } from '@localess/shared';

/** A file or folder that can not be deleted, and what uses it. */
export interface InUseDialogContext {
  asset: Asset;
  usage: AssetUsage;
  /** Where a file is, by folder names (`assetLocation`). */
  locationOf: (parentId: string | undefined) => string;
}

/** The id of the file to replace in the documents that use it; `undefined`: closed. */
export type InUseDialogResult = string | undefined;
