import { Logger } from '@nestjs/common';

import { errorMessage } from '../../shared/utils/error-message.js';
import type { StorageDriver } from './storage.driver.js';

/**
 * Logs where files are stored, and an error when it can't be read (a wrong bucket name, missing credentials or rights).
 * Called once the server listens and never fails it: translations and published content don't need the files. Only
 * reads; `localess check` also writes.
 */
export async function reportStorage(storage: StorageDriver): Promise<void> {
  const logger = new Logger('Storage');
  try {
    // Not `stat`: S3 answers a missing bucket and a missing object alike there.
    await storage.read('.localess-check');
    logger.log(`Files are stored in ${storage.name}`);
  } catch (error) {
    logger.error(`Files can't be read from ${storage.name} (\`localess check\` tests it again): ${errorMessage(error)}`);
  }
}
