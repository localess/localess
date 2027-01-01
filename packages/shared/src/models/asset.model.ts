import { AssetFileType } from './schema.model.js';
import type { Timestamp } from './timestamp.js';

export type Asset = AssetFile | AssetFolder;

export enum AssetKind {
  FOLDER = 'folder',
  FILE = 'file',
}

/** What the asset list sorts by (folders always first): the name by default. */
export const ASSET_SORT_FIELDS = ['name', 'size', 'type', 'createdAt', 'updatedAt'] as const;
export type AssetSortField = (typeof ASSET_SORT_FIELDS)[number];

/** The media type prefix of each file type an Asset field accepts; `ANY` has none. */
export const ASSET_FILE_TYPE_MIME: Partial<Record<AssetFileType, string>> = {
  [AssetFileType.AUDIO]: 'audio/',
  [AssetFileType.TEXT]: 'text/',
  [AssetFileType.IMAGE]: 'image/',
  [AssetFileType.VIDEO]: 'video/',
  [AssetFileType.APPLICATION]: 'application/',
};

export interface AssetBase {
  id: string;
  /**
   * Firestore id of an asset imported from Firebase, for display. Old asset URLs redirect to the UUID one, and
   * content imported from Firebase may still reference the asset by it.
   */
  legacyId?: string;
  kind: AssetKind;
  name: string;
  /** The folder this asset is in; absent at the root. */
  parentId?: string;

  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** A folder as the editor's folder map holds it (`GET …/assets/folders`). */
export interface AssetFolderSummary {
  id: string;
  parentId?: string;
  name: string;
}

/**
 * A file in the light list of every file of a space (`GET …/assets/files`), which `SpaceStore` holds once an editor
 * shows an Asset or Assets field: what the field shows (name, extension, thumbnail, size, dimensions, duration).
 */
export interface AssetFileSummary {
  id: string;
  parentId?: string;
  name: string;
  extension: string;
  type: string;
  size: number;
  metadata?: { width?: number; height?: number; duration?: number };
}

/**
 * App API `GET …/assets/:id/usage`: where a file, or any file under a folder, is in use. Such an asset can not be deleted.
 */
export interface AssetUsage {
  /**
   * The documents using one: their draft, where the editor shows it (`shownAssets`), or what is published, in any
   * locale. How many, and the first five by full slug.
   */
  documents: {
    count: number;
    /** Of them, those whose published version uses it: what is online. */
    published: number;
    first: AssetUsageDocument[];
  };
  /** The files in use (a file: itself, when it is): how many, and the first five by name. */
  files: { count: number; first: AssetUsageFile[] };
}

export interface AssetUsageDocument {
  name: string;
  fullSlug: string;
  /** What is published uses it. */
  published?: true;
  /** Only what is published uses it, no longer the draft: publishing the document again takes it out. */
  publishedOnly?: true;
}

export interface AssetUsageFile {
  id: string;
  name: string;
  extension: string;
  type: string;
  parentId?: string;
  /** How many documents use it. */
  documents: number;
}

/** Whether `type` is the same kind of file as `other` (both images, both videos, …), so that it fits wherever that one does. */
export function isSameFileKind(type: string, other: string): boolean {
  return type.split('/')[0].toLowerCase() === other.split('/')[0].toLowerCase();
}

/** Whether any document uses the asset. */
export function isAssetInUse(usage: AssetUsage): boolean {
  return usage.documents.count > 0;
}

export interface AssetFolder extends AssetBase {
  kind: AssetKind.FOLDER;
}

export interface AssetFile extends AssetBase {
  kind: AssetKind.FILE;
  extension: string;
  type: string;
  size: number;
  alt?: string;
  metadata?: AssetFileMetadata;
  source?: string;
  /**
   * The asset has no stored file (imported from Firebase without it: too large to serve there, or missing): its URLs
   * answer 404 until one is uploaded to it (`PUT …/assets/:id/file`).
   */
  missingFile?: true;
}

export type AssetFileMetadata =
  | {
      format?: string;
      width?: number;
      height?: number;
      orientation?: 'landscape' | 'portrait' | 'squarish';
    }
  | {
      type: 'image';
      format?: string;
      width?: number;
      height?: number;
      orientation?: 'landscape' | 'portrait' | 'squarish';
      /**
       * Playback length in **whole seconds**, for animated images.
       *
       * Normalised once, where metadata is generated, rather than at every read — exiftool reports
       * this as a number for some containers and a clock string (`'00:01:05.161'`) for others, and
       * the two branches used to disagree about which to store.
       *
       * Documents written before that was unified may still hold a string despite this type. The
       * server reads such a file again in the background (`metadata_version`).
       */
      duration?: number;
      /**
       * Frame count, recorded only for genuine animations.
       *
       * A static GIF reports one page and a static WebP reports none, so storing the raw value
       * would make the field's presence meaningless. Held on the document so the transform route
       * can reject an oversized animation *before* downloading it, rather than downloading and
       * probing to find out.
       */
      pages?: number;
      /** Whether the image carries an alpha channel, so a consumer knows a background matters. */
      hasAlpha?: boolean;
    }
  | {
      type: 'video';
      format?: string;
      width?: number;
      height?: number;
      orientation?: 'landscape' | 'portrait' | 'squarish';
      /** Playback length in **whole seconds**. See the note on the image variant above. */
      duration?: number;
    };

export function isFolder(asset: Asset): asset is AssetFolder {
  return asset.kind === AssetKind.FOLDER;
}

export function isFile(asset: Asset): asset is AssetFile {
  return asset.kind === AssetKind.FILE;
}

// Import and Export
export type AssetFolderExport = Omit<AssetFolder, 'createdAt' | 'updatedAt'>;

export type AssetFileExport = Omit<AssetFile, 'createdAt' | 'updatedAt'>;

export type AssetExport = AssetFileExport | AssetFolderExport;

/** The longest alt text of an image, in the dialog, on upload and on the server. */
export const ASSET_ALT_MAX_LENGTH = 500;
