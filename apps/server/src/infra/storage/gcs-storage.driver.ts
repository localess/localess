import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';

import { type Bucket, type File, IdempotencyStrategy, Storage, type StorageOptions } from '@google-cloud/storage';

import { mapWithConcurrency } from '../http/v1/map-with-concurrency.js';
import { createMeter } from './meter.js';
import { ByteRange, StorageDriver, StoredObject, StoredObjectInfo } from './storage.driver.js';
import { checkStorageKey, checkStoragePrefix } from './storage-key.js';

/** Bytes per request of an upload, kept in memory to send again when a request fails; a multiple of 256 KB. */
const CHUNK_SIZE = 8 * 1024 * 1024;
/** GCS deletes one object per request. */
const DELETES = 20;

/**
 * No such object. A missing bucket is a 404 too, told apart only by its text, and stays an error: a wrong bucket name
 * must not look like every file being gone.
 */
const isMissing = (error: unknown) =>
  error instanceof Error && Number((error as { code?: unknown }).code) === 404 && !/bucket does not exist/i.test(reason(error));

/** The service's own words: for a download they are in the answer's body, and the message is only its status. */
function reason(error: Error): string {
  const body = (error as { response?: { data?: unknown } }).response?.data;
  return typeof body === 'string' && body ? body : error.message;
}

/** Objects in a Google Cloud Storage bucket. */
export class GcsStorageDriver implements StorageDriver {
  readonly name: string;
  private readonly bucket: Bucket;

  /** `client`: credentials by default from where Google's client finds them (Application Default Credentials). */
  constructor(bucket: string, client: StorageOptions = {}) {
    this.name = `Google Cloud Storage bucket ${bucket}`;
    // Retries an upload or a delete as well: sent twice, either ends the same.
    const retryOptions = { ...client.retryOptions, idempotencyStrategy: IdempotencyStrategy.RetryAlways };
    this.bucket = new Storage({ ...client, retryOptions }).bucket(bucket);
  }

  private file(key: string): File {
    return this.bucket.file(checkStorageKey(key));
  }

  /** A resumable upload: the object appears when its last chunk is in, with its checksum checked by the service. */
  async put(key: string, data: Buffer | Readable): Promise<StoredObjectInfo> {
    const target = this.file(key).createWriteStream({ chunkSize: CHUNK_SIZE, contentType: 'application/octet-stream' });
    const meter = createMeter();
    await pipeline(Buffer.isBuffer(data) ? Readable.from([data]) : data, meter.stream, target);
    return meter.info();
  }

  async stat(key: string): Promise<{ size: number } | undefined> {
    const file = this.file(key);
    try {
      const [metadata] = await file.getMetadata();
      return { size: Number(metadata.size) };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async read(key: string): Promise<Buffer | undefined> {
    const object = await this.open(key);
    return object && buffer(object.stream);
  }

  async open(key: string, range?: ByteRange): Promise<StoredObject | undefined> {
    // `decompress: false`: the bytes as they are stored, so that the size and ranges are those of the stream.
    const stream = this.file(key).createReadStream({ ...range, decompress: false });
    try {
      const size = await new Promise<number>((resolve, reject) => {
        stream.once('error', reject);
        // The size of the whole, with a range too.
        stream.once('response', (response: { headers: Headers }) => {
          stream.off('error', reject);
          resolve(Number(response.headers.get('x-goog-stored-content-length')));
        });
        // The request is only sent once somebody reads.
        stream.read(0);
      });
      return { size, stream };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw new Error(reason(error as Error), { cause: error });
    }
  }

  async delete(key: string): Promise<void> {
    await this.file(key).delete({ ignoreNotFound: true });
  }

  async deletePrefix(prefix: string): Promise<void> {
    let pageToken: string | undefined;
    checkStoragePrefix(prefix);
    do {
      const [files, next] = await this.bucket.getFiles({ prefix, autoPaginate: false, pageToken });
      await mapWithConcurrency(files, DELETES, file => file.delete({ ignoreNotFound: true }));
      pageToken = (next as { pageToken?: string } | null)?.pageToken;
    } while (pageToken);
  }

  localPath(key: string): undefined {
    checkStorageKey(key);
    return undefined;
  }
}
