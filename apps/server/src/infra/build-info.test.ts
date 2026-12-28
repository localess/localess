import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readBuildTime, SERVER_VERSION } from './build-info.js';
import { registerResponseHeaders } from './http/response-headers.js';

describe('build info', () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'localess-build-'));
    file = join(dir, 'build-info.json');
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reads the build time, and none without the file or with anything else in it', async () => {
    expect(readBuildTime(file)).toBeUndefined();
    for (const [content, time] of [
      ['{"version":"5.1.0","time":"2026-12-28T10:00:00.000Z"}', '2026-12-28T10:00:00.000Z'],
      ['{"time":"yesterday\\n"}', undefined],
      ['{"time":1}', undefined],
      ['{}', undefined],
      ['not json', undefined],
    ] as const) {
      await writeFile(file, content);
      expect(readBuildTime(file), content).toBe(time);
    }
  });

  it('sends the build time with the version, and only the version when it is unknown', async () => {
    const answer = async (time?: string) => {
      const fastify = Fastify();
      registerResponseHeaders(fastify, time);
      fastify.get('/', async () => 'ok');
      return (await fastify.inject('/')).headers;
    };
    expect(await answer('2026-12-28T10:00:00.000Z')).toMatchObject({
      'x-localess-version': SERVER_VERSION,
      'x-localess-build-time': '2026-12-28T10:00:00.000Z',
    });
    expect((await answer(''))['x-localess-version']).toBe(SERVER_VERSION);
    expect(await answer('')).not.toHaveProperty('x-localess-build-time');
  });
});
