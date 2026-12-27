import { Readable } from 'node:stream';

import { PassThroughClient } from 'google-auth-library';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type FakeBucket, refuseOutsideNetwork } from '../../../test/fake-bucket.js';
import { fakeGcs, gcsError } from '../../../test/fake-gcs.js';
import { storageDriverContract } from '../../../test/storage-driver-contract.js';
import { GcsStorageDriver } from './gcs-storage.driver.js';

describe('GcsStorageDriver', () => {
  let bucket: FakeBucket;
  let storage: GcsStorageDriver;
  const create = (name: string) =>
    new GcsStorageDriver(name, {
      apiEndpoint: bucket.url,
      projectId: 'test',
      authClient: new PassThroughClient(),
      retryOptions: { retryDelayMultiplier: 1 },
    });

  beforeAll(async () => {
    refuseOutsideNetwork();
    bucket = await fakeGcs('files');
    storage = create('files');
  });
  beforeEach(() => bucket.clear());
  afterAll(() => bucket.close());

  storageDriverContract(() => storage);

  it('has no file on this machine, and still refuses a wrong key', () => {
    expect(storage.localPath('spaces/s1/file')).toBeUndefined();
    expect(() => storage.localPath('../outside')).toThrow('Invalid storage key');
  });

  it('a wrong bucket or missing rights is an error, not a missing file', async () => {
    const elsewhere = create('other');
    await expect(elsewhere.read('a')).rejects.toThrow('The specified bucket does not exist');
    await expect(elsewhere.stat('a')).rejects.toThrow('The specified bucket does not exist');
    await expect(elsewhere.put('a', Buffer.from('x'))).rejects.toThrow('The specified bucket does not exist');
    const { status, body } = gcsError(403, 'sa@project does not have storage.objects.get access');
    bucket.fail = () => ({ status, body: String(body) });
    await expect(storage.read('a')).rejects.toThrow('does not have storage.objects.get access');
    await expect(storage.stat('a')).rejects.toThrow('does not have storage.objects.get access');
  });

  it('sends a chunk again when the service fails once', async () => {
    const chunks = Array.from({ length: 17 }, (_, index) => Buffer.alloc(1024 * 1024, index + 1));
    let failures = 0;
    bucket.fail = request =>
      request.method === 'PUT' && request.headers['content-range']?.startsWith('bytes 8388608-') && !failures++
        ? { status: 503, body: 'unavailable' }
        : undefined;
    await storage.put('large', Readable.from(chunks));
    expect(failures).toBeGreaterThan(1);
    expect(bucket.objects.get('large')?.equals(Buffer.concat(chunks))).toBe(true);
  });

  it('fails when a file of a folder could not be deleted', async () => {
    await storage.put('spaces/a/1', Buffer.from('1'));
    const { status, body } = gcsError(403, 'no right to delete');
    bucket.fail = request => (request.method === 'DELETE' ? { status, body: String(body) } : undefined);
    await expect(storage.deletePrefix('spaces/a/')).rejects.toThrow('no right to delete');
  });
});
