import { afterAll, beforeAll, beforeEach, describe } from 'vitest';

import { loadConfig } from '../src/infra/config/config.js';
import { newUuid } from '../src/infra/database/id.js';
import { createStorageDriver } from '../src/infra/storage/create-storage-driver.js';
import type { StorageDriver } from '../src/infra/storage/storage.driver.js';
import { checkStoragePrefix } from '../src/infra/storage/storage-key.js';
import { storageDriverContract } from './storage-driver-contract.js';

/** The storage seen from inside a folder, so that a run touches nothing else in the bucket. */
function inFolder(storage: StorageDriver, folder: string): StorageDriver {
  return {
    name: storage.name,
    put: (key, data) => storage.put(folder + key, data),
    stat: key => storage.stat(folder + key),
    read: key => storage.read(folder + key),
    open: (key, range) => storage.open(folder + key, range),
    delete: key => storage.delete(folder + key),
    // Checked first: an empty prefix would be the whole folder here.
    deletePrefix: async prefix => storage.deletePrefix(folder + checkStoragePrefix(prefix)),
    localPath: key => storage.localPath(folder + key),
  };
}

/**
 * The contract against a real bucket, by hand before a release: what `fake-s3.ts` and `fake-gcs.ts` can't show (the
 * credentials, the rights, the service's own limits). It takes the settings of an install and cleans up after itself:
 *
 *   LOCALESS_TEST_REAL_BUCKET=true LOCALESS_STORAGE_URL=s3://… pnpm server:test test/real-bucket.test.ts
 */
describe.skipIf(process.env['LOCALESS_TEST_REAL_BUCKET'] !== 'true')('a real bucket', { timeout: 10 * 60 * 1000 }, () => {
  const run = `localess-test-${newUuid()}/`;
  let storage: StorageDriver;
  let current: StorageDriver;
  let test = 0;

  beforeAll(async () => {
    storage = await createStorageDriver(loadConfig().storage);
  });
  beforeEach(() => {
    current = inFolder(storage, `${run}${++test}/`);
  });
  afterAll(() => storage?.deletePrefix(run));

  storageDriverContract(() => current);
});
