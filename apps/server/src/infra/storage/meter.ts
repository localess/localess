import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';

import type { StoredObjectInfo } from './storage.driver.js';

/**
 * A stream that passes bytes on and counts them: `info()`, once it has ended, is their size and md5. Computed here in
 * every driver, as a bucket has no md5 to give for an upload sent in parts.
 */
export function createMeter(): { stream: Transform; info(): StoredObjectInfo } {
  const hash = createHash('md5');
  let size = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      size += chunk.length;
      callback(null, chunk);
    },
  });
  return { stream, info: () => ({ size, md5: hash.digest('base64') }) };
}
