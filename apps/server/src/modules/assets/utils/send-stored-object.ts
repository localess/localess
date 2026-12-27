import { Readable } from 'node:stream';

import type { FastifyReply, FastifyRequest } from 'fastify';

import type { StorageDriver, StoredObject } from '../../../infra/storage/storage.driver.js';
import { parseByteRange } from './byte-range.js';

export interface StoredObjectResponse {
  key: string;
  /** The object's size, as its row has it: a `Range` is read against it before the object is opened. */
  size: number;
  /** Sent with the object (200, 206) and with a range outside it (416), never when the object is missing. */
  headers: Record<string, string>;
}

/**
 * Streams a stored object, honouring a single `Range` (videos are where clients seek and resume): `206` with the range,
 * `416` for one outside the object, the whole object otherwise. The object is opened before any header is set: `false`,
 * with nothing sent, when it is missing, for the caller to answer.
 */
export async function sendStoredObject(
  request: FastifyRequest,
  reply: FastifyReply,
  storage: Pick<StorageDriver, 'open' | 'stat'>,
  { key, size, headers }: StoredObjectResponse,
): Promise<boolean> {
  const range = parseByteRange(request.headers.range, size);
  if (range === 'unsatisfiable') {
    void reply.headers(headers).header('accept-ranges', 'bytes').code(416).header('content-range', `bytes */${size}`).send();
    return true;
  }
  const object = request.method === 'HEAD' ? await headOf(storage, key) : await storage.open(key, range);
  if (!object) return false;
  void reply.headers(headers).header('accept-ranges', 'bytes');
  if (range) {
    void reply
      .code(206)
      .header('content-range', `bytes ${range.start}-${range.end}/${object.size}`)
      .header('content-length', range.end - range.start + 1);
  } else {
    void reply.header('content-length', object.size);
  }
  void reply.send(object.stream);
  return true;
}

/**
 * The object for a HEAD request, without its bytes: Fastify answers HEAD with the GET handler, and would read the whole
 * object only to drop it.
 */
async function headOf(storage: Pick<StorageDriver, 'stat'>, key: string): Promise<StoredObject | undefined> {
  const object = await storage.stat(key);
  return object && { size: object.size, stream: Readable.from([]) };
}
