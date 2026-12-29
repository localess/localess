import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';

import { describe, expect, it } from 'vitest';

import { FileTooLargeError, limited } from './limited.js';

describe('limited', () => {
  it('passes a source of at most the cap through', async () => {
    expect(await text(limited(Readable.from([Buffer.from('12345'), Buffer.from('67890')]), 10, 'up.json'))).toBe('1234567890');
  });

  it('fails past the cap', async () => {
    await expect(text(limited(Readable.from([Buffer.alloc(11)]), 10, 'up.json'))).rejects.toBeInstanceOf(FileTooLargeError);
  });

  it('passes on an error of its source (an aborted upload)', async () => {
    const source = new Readable({ read() {} });
    const failed = text(limited(source, 10, 'up.json'));
    source.destroy(new Error('aborted'));
    await expect(failed).rejects.toThrow('aborted');
  });
});
