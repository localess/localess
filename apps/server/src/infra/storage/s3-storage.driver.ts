import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';

import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  paginateListObjectsV2,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

import type { R2StorageConfig, S3StorageConfig } from '../config/config.js';
import { createMeter } from './meter.js';
import { ByteRange, StorageDriver, StoredObject, StoredObjectInfo } from './storage.driver.js';
import { checkStorageKey, checkStoragePrefix } from './storage-key.js';

/**
 * No such object: `NoSuchKey`, or `NotFound` for a `HEAD`, whose answer has no body to say more. A missing bucket is a
 * 404 too (`NoSuchBucket`) and stays an error: a wrong bucket name must not look like every file being gone.
 */
const isMissing = (error: unknown) => error instanceof Error && ['NoSuchKey', 'NotFound'].includes(error.name);

const CONNECTION: S3ClientConfig['requestHandler'] = {
  connectionTimeout: 5_000,
  // Each file being served holds a connection for as long as its client takes to read it. With the default of 50, as
  // many slow clients would leave none for anybody else.
  httpsAgent: { maxSockets: 1_000 },
  httpAgent: { maxSockets: 1_000 },
};

/** AWS S3: credentials, and the region when it isn't given, from where the SDK finds them (environment, profile, role). */
export const awsClient = (config: S3StorageConfig): S3ClientConfig => ({ region: config.region, requestHandler: CONNECTION });

/** Cloudflare R2, at its account's address. */
export const r2Client = (config: R2StorageConfig): S3ClientConfig => ({
  region: 'auto',
  endpoint: config.endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  // The SDK's own default adds AWS's newer checksums to every request; only where S3 requires one is enough here.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  requestHandler: CONNECTION,
});

/**
 * Objects in a bucket reached with the S3 API: AWS S3, or Cloudflare R2, which has no other API for a server with a
 * token for one bucket.
 */
export class S3StorageDriver implements StorageDriver {
  private readonly client: S3Client;

  constructor(
    readonly name: string,
    private readonly bucket: string,
    client: S3ClientConfig,
  ) {
    this.client = new S3Client(client);
  }

  /**
   * `Upload` sends anything over 5 MB in parts of equal size (R2 refuses others), four at a time, so at most about 20 MB
   * are in memory. It drops the parts when it fails; the object appears only when all of them are there.
   */
  async put(key: string, data: Buffer | Readable): Promise<StoredObjectInfo> {
    checkStorageKey(key);
    const meter = createMeter();
    const upload = new Upload({ client: this.client, params: { Bucket: this.bucket, Key: key, Body: meter.stream } });
    // A source that fails destroys the meter with its error, which fails the upload: one place to catch both.
    const source = pipeline(Buffer.isBuffer(data) ? Readable.from([data]) : data, meter.stream).catch(() => undefined);
    try {
      await upload.done();
    } catch (error) {
      meter.stream.destroy();
      throw error;
    } finally {
      await source;
    }
    return meter.info();
  }

  async stat(key: string): Promise<{ size: number } | undefined> {
    checkStorageKey(key);
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: head.ContentLength ?? 0 };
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
    checkStorageKey(key);
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range && `bytes=${range.start}-${range.end}` }),
      );
      // `bytes 2-5/10`: with a range, the content length is the range's.
      const whole = object.ContentRange?.split('/')[1];
      return { size: Number(whole ?? object.ContentLength ?? 0), stream: object.Body as Readable };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: checkStorageKey(key) }));
  }

  async deletePrefix(prefix: string): Promise<void> {
    // A page is at most 1,000 objects, as many as one `DeleteObjects` takes.
    for await (const page of paginateListObjectsV2({ client: this.client }, { Bucket: this.bucket, Prefix: checkStoragePrefix(prefix) })) {
      if (!page.Contents?.length) continue;
      const { Errors: errors } = await this.client.send(
        new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Quiet: true, Objects: page.Contents.map(it => ({ Key: it.Key })) } }),
      );
      // The answer is a 200 even when objects could not be deleted.
      if (errors?.length) {
        throw new Error(
          `${errors.length} object(s) under ${prefix} could not be deleted: ${errors[0].Code} ${errors[0].Message ?? ''}`.trim(),
        );
      }
    }
  }

  localPath(key: string): undefined {
    checkStorageKey(key);
    return undefined;
  }
}
