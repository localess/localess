import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { StorageDriver } from '../../infra/storage/storage.driver.js';
import { ASSET_METADATA_VERSION, AssetMetadataService, type ExtractedMetadata } from './asset-metadata.service.js';

const SAMPLES = join(import.meta.dirname, '../../../test/fixtures/metadata');

/**
 * What the current version reads from the sample files (`test/fixtures/metadata`), kept per version.
 *
 * A test below fails after you changed the extraction, or updated exiftool or sharp? Then installs hold metadata this
 * build would not write any more: raise ASSET_METADATA_VERSION, and add the new values here under the new version (leave the
 * old ones). Every install then reads its images and videos again in the background. A new field needs a sample that has it.
 */
const READ: Record<number, Record<string, Pick<ExtractedMetadata, 'metadata' | 'alt'>>> = {
  1: {
    'animated.gif': {
      metadata: { type: 'image', format: 'gif', duration: 2, width: 24, height: 16, orientation: 'landscape', pages: 3, hasAlpha: true },
    },
    'animated.webp': {
      metadata: { type: 'image', format: 'webp', duration: 2, width: 24, height: 16, orientation: 'landscape', pages: 3, hasAlpha: false },
    },
    'clip-turned.mp4': { metadata: { type: 'video', format: 'mp4', duration: 3, width: 36, height: 64, orientation: 'portrait' } },
    'clip.mp4': { metadata: { type: 'video', format: 'mp4', duration: 3, width: 64, height: 36, orientation: 'landscape' } },
    'clip.webm': { metadata: { type: 'video', format: 'webm', duration: 2, width: 48, height: 48, orientation: 'squarish' } },
    'logo.svg': { metadata: { type: 'image', format: 'svg', width: 40, height: 20, orientation: 'landscape', hasAlpha: true } },
    'photo-turned.jpg': {
      metadata: { type: 'image', format: 'jpg', width: 48, height: 64, orientation: 'portrait', hasAlpha: false },
      alt: 'A blue wall',
    },
    'transparent.png': { metadata: { type: 'image', format: 'png', width: 32, height: 32, orientation: 'squarish', hasAlpha: true } },
  },
};

const TYPES: Record<string, string> = {
  gif: 'image/gif',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

describe('AssetMetadataService', () => {
  const storage = { localPath: (key: string) => join(SAMPLES, key) } as StorageDriver;
  const service = new AssetMetadataService(storage);

  afterAll(() => service.onApplicationShutdown());

  const extract = (name: string) => service.extract(name, TYPES[name.split('.').pop()!], null);

  it('has the values of its version written down', () => {
    expect(Object.keys(READ).map(Number).at(-1)).toBe(ASSET_METADATA_VERSION);
  });

  it.each(Object.entries(READ[ASSET_METADATA_VERSION] ?? {}))(
    'reads the same from %s as when this version was made (else raise ASSET_METADATA_VERSION, see READ)',
    async (name, expected) => {
      expect(await extract(name)).toEqual({ ...expected, version: ASSET_METADATA_VERSION });
    },
  );

  it('gives no version to a file it could not try, nor to one that is no image or video', async () => {
    expect(await service.extract('no-such-file.png', 'image/png', null)).toEqual({});
    expect(await service.extract('logo.svg', 'application/pdf', null)).toEqual({});
  });
});
