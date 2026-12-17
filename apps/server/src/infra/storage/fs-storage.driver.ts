import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { ByteRange, StorageDriver, StoredObject, StoredObjectInfo } from './storage.driver.js';
import { checkStorageKey, checkStoragePrefix } from './storage-key.js';

/** No file at the path: nothing there, a folder, or a file where the key has a folder. A bucket answers all three alike. */
const isMissing = (error: unknown) => ['ENOENT', 'EISDIR', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '');

/** Objects as files under a root directory (default `$LOCALESS_DATA_DIR/storage`). */
export class FsStorageDriver implements StorageDriver {
  constructor(private readonly root: string) {}

  /** Resolves a key inside the root, refusing anything that would escape it (a Windows drive, `C:x`, included). */
  private path(key: string): string {
    const path = resolve(this.root, checkStorageKey(key));
    const rel = relative(this.root, path);
    if (!rel || rel.startsWith('..') || rel.split(sep).includes('..') || resolve(this.root, rel) !== path) {
      throw new Error(`Invalid storage key '${key}'`);
    }
    return path;
  }

  async put(key: string, data: Buffer | Readable): Promise<StoredObjectInfo> {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    // Write to a sibling temp file and rename, so readers never see a half-written object.
    const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    const hash = createHash('md5');
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        size += chunk.length;
        callback(null, chunk);
      },
    });
    try {
      await pipeline(Buffer.isBuffer(data) ? Readable.from([data]) : data, meter, createWriteStream(temp));
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return { size, md5: hash.digest('base64') };
  }

  async stat(key: string): Promise<{ size: number } | undefined> {
    try {
      const info = await stat(this.path(key));
      return info.isFile() ? { size: info.size } : undefined;
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async read(key: string): Promise<Buffer | undefined> {
    try {
      return await readFile(this.path(key));
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async open(key: string, range?: ByteRange): Promise<StoredObject | undefined> {
    const path = this.path(key);
    let file;
    try {
      file = await open(path);
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
    const info = await file.stat();
    if (!info.isFile()) {
      await file.close();
      return undefined;
    }
    // The stream closes the file when it ends or is destroyed.
    return { size: info.size, stream: file.createReadStream(range) };
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.path(key));
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    // Retries: on Windows a file just written is often still held (antivirus, a reader closing) and `rm` fails with
    // EBUSY or EPERM; a failed upload's file would then wait an hour for the sweeper.
    await rm(this.path(checkStoragePrefix(prefix).slice(0, -1)), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }

  localPath(key: string): string | undefined {
    return this.path(key);
  }
}
