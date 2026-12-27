import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reportStorage } from './report-storage.js';
import type { StorageDriver } from './storage.driver.js';

describe('reportStorage', () => {
  afterEach(() => vi.restoreAllMocks());
  const storage = (read: () => Promise<undefined>) => ({ name: 'AWS S3 bucket files', read }) as unknown as StorageDriver;

  it('logs where the files are', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await reportStorage(storage(async () => undefined));
    expect(log).toHaveBeenCalledWith('Files are stored in AWS S3 bucket files');
  });

  it('logs an error for a storage that cannot be read, and does not fail', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await reportStorage(storage(() => Promise.reject(new Error('Access Denied'))));
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/AWS S3 bucket files .*: Access Denied$/));
  });
});
