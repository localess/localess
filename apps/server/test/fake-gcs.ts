import { createHash, randomUUID } from 'node:crypto';

import { CRC32C } from '@google-cloud/storage';

import { type Answer, type FakeBucket, requestedRange, serveBucket } from './fake-bucket.js';

const PAGE = 1000;
const CHUNK_UNIT = 256 * 1024;

const json = (status: number, body: unknown): Answer => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const crc32c = (bytes: Buffer) => {
  const crc = new CRC32C();
  crc.update(bytes);
  return crc.toString();
};
const hashes = (bytes: Buffer) => ({ crc32c: crc32c(bytes), md5Hash: createHash('md5').update(bytes).digest('base64') });
const metadata = (bucket: string, name: string, bytes: Buffer) => ({ bucket, name, size: String(bytes.length), ...hashes(bytes) });

export const gcsError = (status: number, message: string): Answer =>
  json(status, { error: { code: status, message, errors: [{ message, domain: 'global', reason: 'notFound' }] } });

/**
 * The part of the GCS JSON API the driver uses, with the rules it must respect: resumable uploads in chunks of a
 * multiple of 256 KB that follow on from each other, checksums that match, 1,000 names a page. The answers for what is
 * missing are the ones the service gave on 2026-12-17: JSON, but plain text for a download.
 */
export function fakeGcs(name: string): Promise<FakeBucket> {
  const uploads = new Map<string, { key: string; bytes: Buffer }>();

  const receive = (id: string, range: string, expected: string | undefined, body: Buffer, objects: Map<string, Buffer>): Answer => {
    const upload = uploads.get(id);
    if (!upload) return gcsError(404, 'No such upload');
    const [, start, total] = /^bytes (?:(\d+)-\S*|\*)\/(\d+|\*)$/.exec(range) ?? [];
    if (body.length && Number(start) !== upload.bytes.length) return gcsError(503, `Expected byte ${upload.bytes.length}, got ${start}`);
    upload.bytes = Buffer.concat([upload.bytes, body]);
    if (total === undefined || total === '*' || Number(total) !== upload.bytes.length) {
      if (body.length % CHUNK_UNIT) return gcsError(400, 'Invalid request. The number of bytes uploaded must be a multiple of 256 KB.');
      return { status: 308, headers: upload.bytes.length ? { range: `bytes=0-${upload.bytes.length - 1}` } : {} };
    }
    const sent = /crc32c=([^,]+)/.exec(expected ?? '')?.[1];
    if (sent && sent !== hashes(upload.bytes).crc32c) return gcsError(400, 'Provided CRC32C does not match calculated CRC32C');
    objects.set(upload.key, upload.bytes);
    uploads.delete(id);
    return json(200, metadata(name, upload.key, upload.bytes));
  };

  return serveBucket((request, url, body, objects) => {
    const query = url.searchParams;
    const method = request.method;
    const session = query.get('upload_id');
    if (session && method === 'PUT') {
      const header = (it: string) => request.headers[it] as string | undefined;
      return receive(session, header('content-range') ?? '', header('x-goog-hash'), body, objects);
    }
    const [, upload, bucket, object] = /^(\/upload)?\/storage\/v1\/b\/([^/]+)\/o(?:\/(.+))?$/.exec(url.pathname) ?? [];
    const media = query.get('alt') === 'media';
    if (bucket !== name) {
      const message = 'The specified bucket does not exist.';
      return media ? { status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: message } : gcsError(404, message);
    }
    if (upload && query.get('uploadType') === 'resumable') {
      const id = randomUUID();
      uploads.set(id, { key: query.get('name')!, bytes: Buffer.alloc(0) });
      return { status: 200, headers: { location: `http://${request.headers.host}/upload?upload_id=${id}` } };
    }
    if (!object && method === 'GET') {
      const names = [...objects.keys()]
        .filter(it => it.startsWith(query.get('prefix') ?? '') && it > (query.get('pageToken') ?? ''))
        .sort();
      const page = names.slice(0, PAGE);
      return json(200, {
        items: page.map(it => metadata(name, it, objects.get(it)!)),
        nextPageToken: names.length > page.length ? page.at(-1) : undefined,
      });
    }
    const key = decodeURIComponent(object ?? '');
    const bytes = objects.get(key);
    if (!bytes) {
      const message = `No such object: ${name}/${key}`;
      return media ? { status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: message } : gcsError(404, message);
    }
    if (method === 'DELETE') {
      objects.delete(key);
      return { status: 204 };
    }
    if (!media) return json(200, metadata(name, key, bytes));
    const { crc32c: crc, md5Hash } = hashes(bytes);
    const headers = {
      'x-goog-hash': `crc32c=${crc},md5=${md5Hash}`,
      'x-goog-stored-content-encoding': 'identity',
      'x-goog-stored-content-length': String(bytes.length),
    };
    const range = requestedRange(request, bytes.length);
    if (!range) return { status: 200, headers, body: bytes };
    return {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${bytes.length}` },
      body: bytes.subarray(range.start, range.end + 1),
    };
  }, uploads);
}
