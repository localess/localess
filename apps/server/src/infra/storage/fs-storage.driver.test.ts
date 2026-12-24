import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { storageDriverContract } from '../../../test/storage-driver-contract.js';
import { FsStorageDriver } from './fs-storage.driver.js';

describe('FsStorageDriver', () => {
  let root: string;
  let storage: FsStorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'localess-storage-'));
    storage = new FsStorageDriver(root);
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  storageDriverContract(() => storage);

  it('gives the file of a key, and refuses a key outside the root', async () => {
    expect(storage.localPath('spaces/s1/assets/a1/logo.png')).toBe(join(root, 'spaces', 's1', 'assets', 'a1', 'logo.png'));
    expect(() => storage.localPath('../outside')).toThrow('Invalid storage key');
  });

  it('leaves no temp files behind, after a failed put either', async () => {
    await storage.put('k/file', Buffer.from('x'));
    const failing = new Readable({ read: () => failing.destroy(new Error('upload aborted')) });
    await expect(storage.put('k/other', failing)).rejects.toThrow('upload aborted');
    expect(await readdir(join(root, 'k'))).toEqual(['file']);
  });
});
