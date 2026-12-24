import type { Readable } from 'node:stream';

export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');

export interface StoredObjectInfo {
  size: number;
  /** Base64 md5, the same encoding as GCS `md5Hash`. */
  md5: string;
}

export interface ByteRange {
  start: number;
  /** Inclusive. */
  end: number;
}

/** An opened object: its whole `size` (with a range too), and its bytes. Read `stream` or destroy it. */
export interface StoredObject {
  size: number;
  stream: Readable;
}

/**
 * Binary object storage (was the default Cloud Storage bucket). Keys keep the Firebase layout,
 * e.g. `spaces/{spaceId}/assets/{assetId}/{original_name}`, and pass `checkStorageKey` in every driver. Only binaries
 * live here; published JSON moved into Postgres. Every driver passes `test/storage-driver-contract.ts`.
 *
 * A missing object is an answer (`undefined`), not an error. Each call may be a network request: open or read an object
 * and handle `undefined`, rather than `stat` it first.
 */
export interface StorageDriver {
  /** Where the files are, for the log and `localess check`: a folder or a bucket, never a credential. */
  readonly name: string;
  /** Stores or replaces the object. All or nothing: a source that fails midway leaves what was there before. */
  put(key: string, data: Buffer | Readable): Promise<StoredObjectInfo>;
  stat(key: string): Promise<{ size: number } | undefined>;
  read(key: string): Promise<Buffer | undefined>;
  /** Resolves once the object is known to be there, so before a response's headers are sent. `range` is inside it. */
  open(key: string, range?: ByteRange): Promise<StoredObject | undefined>;
  /** A missing object is fine. */
  delete(key: string): Promise<void>;
  /** Deletes every object under a folder; `prefix` ends with `/` (`spaces/{id}/`, see `checkStoragePrefix`). */
  deletePrefix(prefix: string): Promise<void>;
  /**
   * The object's file on this machine, for the tools that read paths (exiftool, ffmpeg); read it, never write or move
   * it. Undefined for storage without one (a bucket): `withLocalFile` then copies the object.
   */
  localPath(key: string): string | undefined;
}
