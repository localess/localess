import dns from 'node:dns';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';

import { vi } from 'vitest';

/** A bucket held in memory, answering on a local port. `S3` and `GCS` speak that service's protocol (`fake-s3.ts`, `fake-gcs.ts`). */
export interface FakeBucket {
  url: string;
  objects: Map<string, Buffer>;
  /** Uploads that were begun and neither finished nor dropped: their parts are billed and not listed. */
  openUploads(): number;
  /** Every request so far: `GET /bucket/key?query`. */
  requests: string[];
  /** Answers instead of the bucket while it returns something: an outage, missing rights. */
  fail: (request: IncomingMessage) => { status: number; body: string } | undefined;
  clear(): void;
  close(): Promise<void>;
}

export interface Answer {
  status: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

export async function serveBucket(
  respond: (request: IncomingMessage, url: URL, body: Buffer, objects: Map<string, Buffer>) => Answer,
  uploads: Map<string, unknown>,
): Promise<FakeBucket> {
  const objects = new Map<string, Buffer>();
  const requests: string[] = [];
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    requests.push(`${request.method} ${request.url}`);
    const body = await buffer(request);
    const answer: Answer = bucket.fail(request) ?? respond(request, new URL(request.url ?? '/', bucket.url), body, objects);
    const content = Buffer.from(answer.body ?? '');
    response.writeHead(answer.status, { 'content-length': content.length, ...answer.headers });
    response.end(request.method === 'HEAD' ? undefined : content);
  };
  // A request cut off by its client ends here, not in the test.
  const server = createServer((request, response) => void handle(request, response).catch(() => response.destroy()));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const bucket: FakeBucket = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    objects,
    requests,
    openUploads: () => uploads.size,
    fail: () => undefined,
    clear() {
      objects.clear();
      uploads.clear();
      requests.length = 0;
      bucket.fail = () => undefined;
    },
    close: () =>
      new Promise(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  return bucket;
}

/** The bytes a `Range` header asks for, or undefined without one. */
export function requestedRange(request: IncomingMessage, size: number): { start: number; end: number } | undefined {
  const [, start, end] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? [];
  return start === undefined ? undefined : { start: Number(start), end: Math.min(end ? Number(end) : size - 1, size - 1) };
}

const lookup = dns.lookup as unknown as (host: string, ...rest: unknown[]) => void;

/** Fails every request to a host by name: a wrong setting in a test must not reach the real service. */
export function refuseOutsideNetwork(): void {
  vi.spyOn(dns, 'lookup').mockImplementation((host: string, ...rest: unknown[]) => {
    if (host === '127.0.0.1') return lookup(host, ...rest);
    const done = rest.at(-1) as (error: Error) => void;
    process.nextTick(done, new Error(`A test asked for ${host}: only local servers are allowed`));
  });
}
