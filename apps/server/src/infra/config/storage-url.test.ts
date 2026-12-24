import { describe, expect, it } from 'vitest';

import { parseStorageUrl, unknownStorageVariables } from './storage-url.js';

const ACCOUNT = '0123456789abcdef0123456789abcdef';

describe('parseStorageUrl', () => {
  it('reads the service, the bucket and where it is', () => {
    expect(parseStorageUrl('s3://my-files?region=eu-central-1')).toEqual({ type: 's3', bucket: 'my-files', region: 'eu-central-1' });
    expect(parseStorageUrl('s3://my-files')).toEqual({ type: 's3', bucket: 'my-files', region: undefined });
    expect(parseStorageUrl('s3://my.files/')).toEqual({ type: 's3', bucket: 'my.files', region: undefined });
    expect(parseStorageUrl('gs://my_files')).toEqual({ type: 'gcs', bucket: 'my_files' });
    expect(parseStorageUrl(`https://${ACCOUNT}.r2.cloudflarestorage.com/my-files`)).toEqual({
      type: 'r2',
      bucket: 'my-files',
      endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
    });
    expect(parseStorageUrl(`https://${ACCOUNT}.eu.r2.cloudflarestorage.com/my-files/`)).toEqual({
      type: 'r2',
      bucket: 'my-files',
      endpoint: `https://${ACCOUNT}.eu.r2.cloudflarestorage.com`,
    });
  });

  it.each([
    'my-files',
    's3:my-files',
    's3://',
    'gs://',
    'minio://my-files',
    'http://localhost:9000/my-files',
    's3://localhost:9000',
    'https://my-files.s3.eu-central-1.amazonaws.com',
    'https://storage.googleapis.com/my-files',
    `http://${ACCOUNT}.r2.cloudflarestorage.com/my-files`,
    `https://my-files.${ACCOUNT}.r2.cloudflarestorage.com`,
    `https://${ACCOUNT}.r2.cloudflarestorage.com.example.com/my-files`,
  ])('refuses %j, showing what it takes', url => {
    expect(parseStorageUrl(url)).toMatch(/must be s3:\/\/<bucket>.*gs:\/\/<bucket>.*r2\.cloudflarestorage\.com\/<bucket>/);
  });

  it('says what is wrong with a URL that is nearly right', () => {
    expect(parseStorageUrl(`https://${ACCOUNT}.r2.cloudflarestorage.com`)).toMatch(/has no bucket/);
    for (const url of ['s3://my-files/folder', 'gs://my-files/folder', `https://${ACCOUNT}.r2.cloudflarestorage.com/my-files/folder`]) {
      expect(parseStorageUrl(url), url).toMatch(/a folder inside it is not supported/);
    }
    expect(parseStorageUrl('s3://my-files?regoin=eu-central-1')).toMatch(/doesn't take \(regoin\)/);
    expect(parseStorageUrl('gs://my-files?region=eu')).toMatch(/doesn't take \(region\)/);
  });

  it('refuses credentials, without repeating them', () => {
    const refused = parseStorageUrl('s3://AKIAKEY:topsecret@my-files');
    expect(refused).toMatch(/must not hold credentials/);
    expect(refused).not.toMatch(/AKIAKEY|topsecret/);
  });
});

describe('unknownStorageVariables', () => {
  it('finds a misspelled setting, not the known ones, blank ones or those Kubernetes adds', () => {
    const env = {
      LOCALESS_STORAGE_URL: 'gs://my-files',
      LOCALESS_STORAGE_DIR: '/files',
      LOCALESS_STORAGE: '',
      LOCALESS_STORAGE_SERVICE_HOST: '10.0.0.1',
      LOCALESS_STORAGE_PORT: 'tcp://10.0.0.1:80',
      LOCALESS_STORAGE_PORT_80_TCP_ADDR: '10.0.0.1',
    };
    expect(unknownStorageVariables(env)).toEqual([]);
    expect(unknownStorageVariables({ ...env, LOCALESS_STORAGE_URI: 'gs://my-files', LOCALESS_STORAGE: 's3' })).toEqual([
      'LOCALESS_STORAGE',
      'LOCALESS_STORAGE_URI',
    ]);
  });
});
