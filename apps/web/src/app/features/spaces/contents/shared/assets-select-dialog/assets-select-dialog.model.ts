import { Asset, AssetFile, AssetFileType } from '@localess/shared';

export interface AssetsSelectDialogContext {
  spaceId: string;
  multiple?: boolean;
  fileType?: AssetFileType;
  /** The ids the field already holds: shown checked and disabled, as they can't be added again. */
  picked?: string[];
  /** How many more the field takes (its Max Values); absent, as many as you like. */
  room?: number;
  /** The file another one is picked for: of the same kind, from its folder first. */
  replaces?: AssetFile;
}

export type AssetsSelectDialogResult = Asset[];
