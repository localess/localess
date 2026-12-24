import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { imagesToDelete, KEEP_DEV } from './prune-images.mjs';

const now = new Date('2026-12-17T12:00:00Z');
const daysAgo = days => new Date(now.getTime() - days * 86_400_000).toISOString();

/** One multi-platform image: the index under `tags` and its two untagged platform manifests. */
function image(name, tags, createdAt) {
  const platforms = ['amd64', 'arm64'].map(arch => ({ digest: `${name}/${arch}`, tags: [], createdAt }));
  return { index: { digest: name, tags, createdAt }, platforms };
}

async function deleted(images, childrenOf) {
  const children = new Map(images.map(it => [it.index.digest, it.platforms.map(p => p.digest)]));
  const versions = images.flatMap(it => [it.index, ...it.platforms]);
  return (await imagesToDelete(versions, childrenOf ?? (async digest => children.get(digest) ?? []), now)).map(it => it.digest).sort();
}

const devTag = day => `5.0.0-dev.202611${String(day).padStart(2, '0')}120000`;

describe('imagesToDelete', () => {
  it('keeps releases, pre-releases and edge whatever their age, with their platforms', async () => {
    const images = [
      image('release', ['5.0.0', '5.0', '5', 'latest'], daysAgo(900)),
      image('patched', ['4.0.0'], daysAgo(900)),
      image('rc', ['5.1.0-rc.1'], daysAgo(900)),
      image('edge', ['edge'], daysAgo(900)),
    ];
    assert.deepEqual(await deleted(images), []);
  });

  it('keeps the newest dated dev images and deletes the rest with their platforms', async () => {
    const images = Array.from({ length: KEEP_DEV + 2 }, (_, i) => image(`dev${i + 1}`, [devTag(i + 1)], daysAgo(30 - i)));
    assert.deepEqual(await deleted(images), ['dev1', 'dev1/amd64', 'dev1/arm64', 'dev2', 'dev2/amd64', 'dev2/arm64']);
  });

  it('keeps an old dated image that dev still points at', async () => {
    const images = Array.from({ length: KEEP_DEV + 1 }, (_, i) => image(`dev${i + 1}`, [devTag(i + 1)], daysAgo(30 - i)));
    images[0].index.tags.push('dev');
    assert.deepEqual(await deleted(images), []);
  });

  it('deletes the image a moving tag left behind, but not one being pushed', async () => {
    const images = [image('replaced', [], daysAgo(2)), image('pushing', [], daysAgo(0.1)), image('edge', ['edge'], daysAgo(5))];
    assert.deepEqual(await deleted(images), ['replaced', 'replaced/amd64', 'replaced/arm64']);
  });

  it('keeps a platform shared with an image that stays', async () => {
    const images = Array.from({ length: KEEP_DEV + 1 }, (_, i) => image(`dev${i + 1}`, [devTag(i + 1)], daysAgo(30 - i)));
    const edge = { ...image('edge', ['edge'], daysAgo(30)), platforms: [] };
    const childrenOf = async digest => (digest === 'edge' ? ['dev1/amd64', 'dev1/arm64'] : [`${digest}/amd64`, `${digest}/arm64`]);
    assert.deepEqual(await deleted([...images, edge], childrenOf), ['dev1']);
  });

  it('deletes nothing when the registry cannot say what an image points at', async () => {
    await assert.rejects(
      deleted([image('edge', ['edge'], daysAgo(5)), image('replaced', [], daysAgo(5))], async () => {
        throw new Error('HTTP 503');
      }),
      /HTTP 503/,
    );
  });
});
