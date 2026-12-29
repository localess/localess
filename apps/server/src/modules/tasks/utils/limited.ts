import { Readable, Transform } from 'node:stream';

/** Thrown when a file is larger than its cap. */
export class FileTooLargeError extends Error {}

/** Passes bytes through until `maxBytes`, then fails: a declared size can't be trusted. */
function capped(maxBytes: number, name: string): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      seen += chunk.length;
      if (seen > maxBytes) callback(new FileTooLargeError(`'${name}' is larger than ${maxBytes} bytes`));
      else callback(null, chunk);
    },
  });
}

/**
 * `source` cut off at `maxBytes` (an `FileTooLargeError`, the rest of the source drained), and failing with the
 * source's own error (an aborted upload) instead of waiting for an end that never comes.
 */
export function limited(source: Readable, maxBytes: number, name: string): Readable {
  const limiter = capped(maxBytes, name);
  source.once('error', error => limiter.destroy(error));
  limiter.once('error', () => source.unpipe(limiter).resume());
  return source.pipe(limiter);
}
