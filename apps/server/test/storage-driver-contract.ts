import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer, text } from 'node:stream/consumers';

import { describe, expect, it } from 'vitest';

import type { StorageDriver } from '../src/infra/storage/storage.driver.js';

const md5 = (bytes: Buffer) => createHash('md5').update(bytes).digest('base64');

/** `count` chunks of 1 MB, all different, so a part sent twice or out of order changes the md5. */
function megabytes(count: number): Buffer[] {
  return Array.from({ length: count }, (_, index) => Buffer.alloc(1024 * 1024, index + 1));
}

/**
 * What every `StorageDriver` does, whatever it stores in: each driver's test calls this with its own storage, empty at
 * the start of each test.
 */
export function storageDriverContract(storage: () => StorageDriver): void {
  const put = (key: string, data: string) => storage().put(key, Buffer.from(data));
  const stored = async (key: string) => (await storage().read(key))?.toString();

  describe('the storage driver contract', () => {
    it('stores a buffer and a stream, reporting the size and the base64 md5 of what was stored', async () => {
      const bytes = Buffer.from('hello localess');
      expect(await storage().put('spaces/s1/assets/a1/original', bytes)).toEqual({ size: bytes.length, md5: md5(bytes) });
      const streamed = await storage().put('spaces/s1/assets/a2/original', Readable.from([Buffer.from('a'), Buffer.from('b')]));
      expect(streamed).toEqual({ size: 2, md5: md5(Buffer.from('ab')) });
      expect(await stored('spaces/s1/assets/a2/original')).toBe('ab');
    });

    it('stores an empty object', async () => {
      const empty = { size: 0, md5: md5(Buffer.alloc(0)) };
      expect(await storage().put('empty/buffer', Buffer.alloc(0))).toEqual(empty);
      expect(await storage().put('empty/stream', Readable.from([]))).toEqual(empty);
      expect(await storage().stat('empty/stream')).toEqual({ size: 0 });
      const object = await storage().open('empty/stream');
      expect(object?.size).toBe(0);
      expect(await text(object!.stream)).toBe('');
    });

    it('stores a stream larger than one part of a multipart upload, byte for byte', async () => {
      const chunks = megabytes(17);
      const whole = Buffer.concat(chunks);
      const expected = { size: whole.length, md5: md5(whole) };
      expect(await storage().put('large', Readable.from(chunks))).toEqual(expected);
      const back = await buffer((await storage().open('large'))!.stream);
      expect({ size: back.length, md5: md5(back) }).toEqual(expected);
    });

    it('replaces an object', async () => {
      await put('a/b', 'first, longer');
      await put('a/b', 'second');
      expect(await stored('a/b')).toBe('second');
      expect(await storage().stat('a/b')).toEqual({ size: 6 });
    });

    it('a source that fails midway fails the put and stores nothing, keeping what was there before', async () => {
      async function* failing(chunks: Buffer[]) {
        yield* chunks;
        throw new Error('upload aborted');
      }
      await put('kept', 'before');
      await expect(storage().put('kept', Readable.from(failing([Buffer.from('half')])))).rejects.toThrow('upload aborted');
      expect(await stored('kept')).toBe('before');
      // Past the first part, when a multipart upload has begun.
      await expect(storage().put('new', Readable.from(failing(megabytes(12))))).rejects.toThrow('upload aborted');
      expect(await storage().stat('new')).toBeUndefined();
    });

    it('answers undefined for a missing object, and for a folder', async () => {
      await put('folder/file', '123');
      for (const key of ['folder/missing', 'nowhere/missing', 'folder', 'folder/file/below']) {
        expect(await storage().stat(key), key).toBeUndefined();
        expect(await storage().read(key), key).toBeUndefined();
        expect(await storage().open(key), key).toBeUndefined();
        expect(await storage().open(key, { start: 0, end: 1 }), key).toBeUndefined();
      }
    });

    it('opens an object whole or by an inclusive range, with the size of the whole', async () => {
      await put('r', '0123456789');
      const ranges: [{ start: number; end: number } | undefined, string][] = [
        [undefined, '0123456789'],
        [{ start: 2, end: 5 }, '2345'],
        [{ start: 0, end: 0 }, '0'],
        [{ start: 9, end: 9 }, '9'],
      ];
      for (const [range, expected] of ranges) {
        const object = await storage().open('r', range);
        expect(object?.size).toBe(10);
        expect(await text(object!.stream)).toBe(expected);
      }
    });

    it('keeps serving after many readers stopped early (a client that closes the tab)', async () => {
      await storage().put('video', Buffer.concat(megabytes(2)));
      for (let reader = 0; reader < 100; reader++) (await storage().open('video'))!.stream.destroy();
      expect((await buffer((await storage().open('video'))!.stream)).length).toBe(2 * 1024 * 1024);
    });

    it('keeps names with spaces and letters outside ASCII', async () => {
      await put('spaces/s1/assets/a1/Fotó été + 100%.jpg', 'jpg');
      expect(await stored('spaces/s1/assets/a1/Fotó été + 100%.jpg')).toBe('jpg');
    });

    it('deletes an object, a missing one too', async () => {
      await put('a/1', '1');
      await put('a/2', '2');
      await storage().delete('a/1');
      await storage().delete('a/1');
      expect(await storage().stat('a/1')).toBeUndefined();
      expect(await stored('a/2')).toBe('2');
    });

    it('deletes everything under a folder and nothing beside it, an empty folder too', async () => {
      await put('spaces/a/assets/1/original', '1');
      await put('spaces/a/assets/1/renditions/thumbnail.webp', '2');
      await put('spaces/ab/assets/1/original', '3');
      await storage().deletePrefix('spaces/a/');
      await storage().deletePrefix('spaces/a/');
      expect(await storage().stat('spaces/a/assets/1/original')).toBeUndefined();
      expect(await storage().stat('spaces/a/assets/1/renditions/thumbnail.webp')).toBeUndefined();
      expect(await stored('spaces/ab/assets/1/original')).toBe('3');
    });

    it('deletes a folder of more objects than one request lists (1,000)', async () => {
      const keys = Array.from({ length: 1001 }, (_, index) => `many/${String(index).padStart(4, '0')}`);
      for (let at = 0; at < keys.length; at += 50) await Promise.all(keys.slice(at, at + 50).map(key => put(key, 'x')));
      await storage().deletePrefix('many/');
      for (const key of [keys[0], keys[999], keys[1000]]) expect(await storage().stat(key), key).toBeUndefined();
    });

    it.each(['../outside', 'a/../../outside', 'a/../b', '/etc/passwd', '', 'a//b', 'a/', 'a/\0b', 'a\\b', '.', '..'])(
      'refuses the key %j',
      async key => {
        const refused = /Invalid storage key/;
        await expect(put(key, 'x')).rejects.toThrow(refused);
        await expect(storage().stat(key)).rejects.toThrow(refused);
        await expect(storage().read(key)).rejects.toThrow(refused);
        await expect(storage().open(key)).rejects.toThrow(refused);
        await expect(storage().delete(key)).rejects.toThrow(refused);
      },
    );

    it.each(['', '/', 'spaces', 'spaces/a', '../', 'spaces/../', 'spaces//'])('refuses the prefix %j', async prefix => {
      await put('spaces/a/1', '1');
      await expect(storage().deletePrefix(prefix)).rejects.toThrow(/Invalid storage/);
      expect(await stored('spaces/a/1')).toBe('1');
    });
  });
}
