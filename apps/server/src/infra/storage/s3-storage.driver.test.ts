import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type FakeBucket, refuseOutsideNetwork } from '../../../test/fake-bucket.js';
import { fakeS3 } from '../../../test/fake-s3.js';
import { storageDriverContract } from '../../../test/storage-driver-contract.js';
import { awsClient, r2Client, S3StorageDriver } from './s3-storage.driver.js';

const credentials = { accessKeyId: 'key', secretAccessKey: 'secret' };
const denied = {
  status: 403,
  body: '<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>',
};

const r2 = { type: 'r2', bucket: 'files', endpoint: 'https://account.r2.cloudflarestorage.com', ...credentials } as const;

describe.each([
  { service: 'AWS S3', equalParts: false, client: { ...awsClient({ type: 's3', bucket: 'files', region: 'eu-central-1' }), credentials } },
  { service: 'Cloudflare R2', equalParts: true, client: r2Client(r2) },
])('S3StorageDriver with $service', ({ equalParts, client }) => {
  let bucket: FakeBucket;
  let storage: S3StorageDriver;
  // The settings of the real service, sent to the local bucket.
  const create = (name: string) => new S3StorageDriver('test', name, { ...client, endpoint: bucket.url, forcePathStyle: true });

  beforeAll(async () => {
    refuseOutsideNetwork();
    bucket = await fakeS3('files', { equalParts });
    storage = create('files');
  });
  beforeEach(() => bucket.clear());
  afterAll(() => bucket.close());

  storageDriverContract(() => storage);

  it('has no file on this machine, and still refuses a wrong key', () => {
    expect(storage.localPath('spaces/s1/file')).toBeUndefined();
    expect(() => storage.localPath('../outside')).toThrow('Invalid storage key');
  });

  it('drops the parts of an upload that fails, whichever side fails', async () => {
    const megabyte = Buffer.alloc(1024 * 1024);
    async function* failing() {
      for (let i = 0; i < 12; i++) yield megabyte;
      throw new Error('client gone');
    }
    await expect(storage.put('a', Readable.from(failing()))).rejects.toThrow('client gone');
    expect(bucket.requests.some(it => it.startsWith('POST') && it.includes('uploads'))).toBe(true);
    expect(bucket.openUploads()).toBe(0);

    bucket.fail = request => (request.url?.includes('partNumber=2') ? denied : undefined);
    const source = Readable.from(Array.from({ length: 12 }, () => megabyte));
    await expect(storage.put('a', source)).rejects.toThrow('Access Denied');
    expect(source.destroyed).toBe(true);
    expect(bucket.openUploads()).toBe(0);
    expect(bucket.objects.size).toBe(0);
  });

  it('sends one request for a file under 5 MB', async () => {
    await storage.put('small', Readable.from([Buffer.from('x')]));
    expect(bucket.requests).toHaveLength(1);
  });

  it('a wrong bucket or missing rights is an error, not a missing file', async () => {
    const elsewhere = create('other');
    await expect(elsewhere.read('a')).rejects.toThrow('The specified bucket does not exist');
    await expect(elsewhere.put('a', Buffer.from('x'))).rejects.toThrow('The specified bucket does not exist');
    bucket.fail = () => denied;
    await expect(storage.read('a')).rejects.toThrow('Access Denied');
    await expect(storage.open('a')).rejects.toThrow('Access Denied');
    await expect(storage.stat('a')).rejects.toThrow();
  });

  it('fails when one file of a folder could not be deleted, though the service answers 200', async () => {
    await storage.put('spaces/a/1', Buffer.from('1'));
    bucket.fail = request =>
      request.url?.includes('delete')
        ? {
            status: 200,
            body: '<?xml version="1.0"?><DeleteResult><Error><Key>spaces/a/1</Key><Code>InternalError</Code><Message>Try again</Message></Error></DeleteResult>',
          }
        : undefined;
    await expect(storage.deletePrefix('spaces/a/')).rejects.toThrow(
      '1 object(s) under spaces/a/ could not be deleted: InternalError Try again',
    );
  });

  it('computes the md5 of a file sent in parts itself', async () => {
    const bytes = Buffer.alloc(11 * 1024 * 1024, 'abc');
    const { md5 } = await storage.put('large', bytes);
    expect(md5).toBe(createHash('md5').update(bytes).digest('base64'));
  });
});
