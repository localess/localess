import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { StorageSweeperService } from '../src/shared/services/storage-sweeper.service.js';
import type { FakeBucket } from './fake-bucket.js';
import { fakeS3 } from './fake-s3.js';
import { S1 } from './ids.js';
import { createTestApp, insertSpace, multipart, type TestApp, userWithAccess, XHR } from './test-app.js';

/** The whole app with its files in a bucket: nothing it does with a file may need a folder on the server. */
describe('an install with its files in a bucket', () => {
  let bucket: FakeBucket;
  let t: TestApp;
  let cookie: string;

  beforeAll(async () => {
    bucket = await fakeS3('files');
    // The AWS SDK's own variables, as in an install.
    vi.stubEnv('AWS_ENDPOINT_URL_S3', bucket.url);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'key');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'secret');
    vi.stubEnv('AWS_REGION', 'eu-central-1');
    t = await createTestApp({ LOCALESS_STORAGE_URL: 's3://files' });
    await insertSpace(t.db, { id: S1, name: 'Bucket', locales: [{ id: 'en', name: 'English' }] });
    cookie = await userWithAccess(t, 'admin@example.com', { role: 'admin' });
  });
  afterAll(async () => {
    await t?.close();
    await bucket?.close();
    vi.unstubAllEnvs();
  });

  it('stores, serves, resizes and deletes an asset', async () => {
    const bytes = await sharp({ create: { width: 800, height: 600, channels: 3, background: 'red' } })
      .jpeg()
      .toBuffer();
    const { payload, contentType } = multipart({}, { filename: 'photo.jpg', type: 'image/jpeg', bytes });
    const created = await t.request({
      method: 'POST',
      url: `/api/app/spaces/${S1}/assets/files`,
      headers: { ...XHR, cookie, 'content-type': contentType },
      payload,
    });
    expect(created.statusCode).toBe(201);
    const assetId = created.json<{ id: string }>().id;
    // Read from a temporary copy (exiftool), as there is no file here.
    expect(bucket.objects.get(`spaces/${S1}/assets/${assetId}/photo.jpg`)?.equals(bytes)).toBe(true);

    const url = `/api/cdn/v1/spaces/${S1}/assets/${assetId}`;
    const original = `${url}/original`;
    const whole = await t.request({ method: 'GET', url: original });
    expect(whole.statusCode).toBe(200);
    expect(whole.rawPayload.equals(bytes)).toBe(true);
    const part = await t.request({ method: 'GET', url: original, headers: { range: 'bytes=2-5' } });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload.equals(bytes.subarray(2, 6))).toBe(true);
    const small = await t.request({ method: 'GET', url: `${url}?w=100` });
    expect((await sharp(small.rawPayload).metadata()).width).toBe(100);

    const asked = bucket.requests.length;
    const revalidated = await t.request({ method: 'GET', url: original, headers: { 'if-none-match': String(whole.headers.etag) } });
    expect(revalidated.statusCode).toBe(304);
    expect(bucket.requests.length).toBe(asked);

    const removed = await t.request({ method: 'DELETE', url: `/api/app/spaces/${S1}/assets/${assetId}`, headers: { ...XHR, cookie } });
    expect(removed.statusCode).toBeLessThan(300);
    await t.app.get(StorageSweeperService).whenIdle();
    expect([...bucket.objects.keys()]).toEqual([]);
  });

  it('answers an error, and keeps running, while the bucket refuses', async () => {
    bucket.fail = () => ({ status: 403, body: '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>' });
    const { payload, contentType } = multipart({}, { filename: 'a.txt', type: 'text/plain', bytes: Buffer.from('x') });
    const refused = await t.request({
      method: 'POST',
      url: `/api/app/spaces/${S1}/assets/files`,
      headers: { ...XHR, cookie, 'content-type': contentType },
      payload,
    });
    expect(refused.statusCode).toBe(500);
    expect((await t.request({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    bucket.fail = () => undefined;
  });
});
