import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { crc32 } from 'node:zlib';

import { type Answer, type FakeBucket, requestedRange, serveBucket } from './fake-bucket.js';

const MIN_PART = 5 * 1024 * 1024;
const PAGE = 1000;

const escape = (text: string) => text.replace(/[&<>"']/g, it => `&#${it.charCodeAt(0)};`);
const unescape = (text: string) =>
  text
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex: string, code: string) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const xml = (status: number, body: string): Answer => ({
  status,
  headers: { 'content-type': 'application/xml' },
  body: `<?xml version="1.0" encoding="UTF-8"?>${body}`,
});
const etag = (bytes: Buffer) => `"${createHash('md5').update(bytes).digest('hex')}"`;
const crc = (bytes: Buffer) => {
  const value = Buffer.alloc(4);
  value.writeUInt32BE(crc32(bytes));
  return value.toString('base64');
};

export const s3Error = (status: number, code: string, message: string): Answer =>
  xml(status, `<Error><Code>${code}</Code><Message>${message}</Message></Error>`);

/**
 * The part of the S3 API the driver uses, with the rules it must respect: path-style addresses, parts of 5 MB or more
 * and (`equalParts`, as R2 requires) of one size, checksums that match, 1,000 keys a page. It accepts any signature.
 */
export function fakeS3(name: string, { equalParts = false } = {}): Promise<FakeBucket> {
  const uploads = new Map<string, Map<number, Buffer>>();
  const refuseWrongChecksum = (request: IncomingMessage, body: Buffer) => {
    const sent = request.headers['x-amz-checksum-crc32'];
    const md5 = request.headers['content-md5'];
    const wrong = (sent && sent !== crc(body)) || (md5 && md5 !== createHash('md5').update(body).digest('base64'));
    return wrong ? s3Error(400, 'BadDigest', 'The checksum you specified did not match what we received.') : undefined;
  };

  const complete = (key: string, id: string, body: Buffer, objects: Map<string, Buffer>): Answer => {
    const parts = uploads.get(id);
    if (!parts) return s3Error(404, 'NoSuchUpload', 'The specified upload does not exist.');
    const listed = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map(it => parts.get(Number(it[1])));
    if (listed.some(it => !it)) return s3Error(400, 'InvalidPart', 'One or more of the specified parts could not be found.');
    const bytes = listed as Buffer[];
    const all = bytes.slice(0, -1);
    if (all.some(it => it.length < MIN_PART)) return s3Error(400, 'EntityTooSmall', 'Your proposed upload is too small.');
    if (equalParts && all.some(it => it.length !== all[0].length)) {
      return s3Error(400, 'InvalidPart', 'All non-trailing parts must have the same length.');
    }
    objects.set(key, Buffer.concat(bytes));
    uploads.delete(id);
    return xml(200, `<CompleteMultipartUploadResult><Key>${escape(key)}</Key><ETag>"multipart-1"</ETag></CompleteMultipartUploadResult>`);
  };

  const list = (query: URLSearchParams, objects: Map<string, Buffer>): Answer => {
    const after = query.get('continuation-token') ?? '';
    const keys = [...objects.keys()].filter(it => it.startsWith(query.get('prefix') ?? '') && it > after).sort();
    const page = keys.slice(0, PAGE);
    const more = keys.length > page.length;
    return xml(
      200,
      `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${escape(page.at(-1)!)}</NextContinuationToken>` : ''}` +
        `${page.map(it => `<Contents><Key>${escape(it)}</Key><Size>${objects.get(it)!.length}</Size></Contents>`).join('')}</ListBucketResult>`,
    );
  };

  return serveBucket((request, url, body, objects) => {
    const [, bucket, ...rest] = url.pathname.split('/');
    const key = rest.map(decodeURIComponent).join('/');
    const query = url.searchParams;
    const id = query.get('uploadId');
    const method = request.method;
    if (bucket !== name) return s3Error(404, 'NoSuchBucket', 'The specified bucket does not exist');
    if (!request.headers.authorization) return s3Error(403, 'AccessDenied', 'Access Denied');
    const refused = refuseWrongChecksum(request, body);
    if (refused) return refused;

    if (!key && method === 'GET') return list(query, objects);
    if (!key && method === 'POST' && query.has('delete')) {
      // S3 requires a checksum on this one.
      if (!Object.keys(request.headers).some(it => it === 'content-md5' || /^x-amz-checksum-(crc|sha)/.test(it))) {
        return s3Error(400, 'InvalidRequest', 'Missing required header for this request: Content-MD5 OR x-amz-checksum-*');
      }
      const keys = [...body.toString().matchAll(/<Key>([^<]*)<\/Key>/g)].map(it => unescape(it[1]));
      if (keys.length > PAGE) return s3Error(400, 'MalformedXML', 'The XML you provided was not well-formed.');
      keys.forEach(it => objects.delete(it));
      return xml(200, '<DeleteResult></DeleteResult>');
    }
    if (method === 'POST' && query.has('uploads')) {
      const upload = randomUUID();
      uploads.set(upload, new Map());
      return xml(200, `<InitiateMultipartUploadResult><UploadId>${upload}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (method === 'POST' && id) return complete(key, id, body, objects);
    if (method === 'PUT' && id) {
      const parts = uploads.get(id);
      if (!parts) return s3Error(404, 'NoSuchUpload', 'The specified upload does not exist.');
      parts.set(Number(query.get('partNumber')), body);
      return { status: 200, headers: { etag: etag(body) } };
    }
    if (method === 'DELETE' && id) return { status: uploads.delete(id) ? 204 : 404 };
    if (method === 'PUT') {
      objects.set(key, body);
      return { status: 200, headers: { etag: etag(body) } };
    }
    if (method === 'DELETE') {
      objects.delete(key);
      return { status: 204 };
    }
    const object = objects.get(key);
    if (!object) return s3Error(404, 'NoSuchKey', 'The specified key does not exist.');
    const range = requestedRange(request, object.length);
    if (range) {
      return {
        status: 206,
        headers: { 'content-range': `bytes ${range.start}-${range.end}/${object.length}`, etag: etag(object) },
        body: object.subarray(range.start, range.end + 1),
      };
    }
    const checksum = request.headers['x-amz-checksum-mode'] ? { 'x-amz-checksum-crc32': crc(object) } : undefined;
    // `body` is left out of a HEAD answer, its length isn't.
    return { status: 200, headers: { etag: etag(object), ...checksum }, body: object };
  }, uploads);
}
