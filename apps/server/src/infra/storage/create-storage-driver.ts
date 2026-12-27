import type { StorageConfig } from '../config/config.js';
import { FsStorageDriver } from './fs-storage.driver.js';
import type { StorageDriver } from './storage.driver.js';

/**
 * The driver of the configured storage. A cloud's client is loaded only when it is the one in use. Nothing is requested
 * yet: a bucket that can't be reached fails the first call, not this.
 */
export async function createStorageDriver(config: StorageConfig): Promise<StorageDriver> {
  switch (config.type) {
    case 'local':
      return new FsStorageDriver(config.dir);
    case 's3': {
      const { S3StorageDriver, awsClient } = await import('./s3-storage.driver.js');
      return new S3StorageDriver(`AWS S3 bucket ${config.bucket}`, config.bucket, awsClient(config));
    }
    case 'r2': {
      const { S3StorageDriver, r2Client } = await import('./s3-storage.driver.js');
      return new S3StorageDriver(`Cloudflare R2 bucket ${config.bucket}`, config.bucket, r2Client(config));
    }
    case 'gcs': {
      const { GcsStorageDriver } = await import('./gcs-storage.driver.js');
      return new GcsStorageDriver(config.bucket);
    }
  }
}
