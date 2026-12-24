import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { imageVersion } from './image-version.mjs';

const now = new Date('2026-12-17T16:02:58.123Z');
const push = { packageVersion: '5.0.0', isHead: true, now };

describe('imageVersion', () => {
  it('dev: a dated tag that never moves, and dev', () => {
    assert.deepEqual(imageVersion({ ...push, ref: 'refs/heads/dev' }), {
      version: '5.0.0-dev.20261217160258',
      tags: ['5.0.0-dev.20261217160258', 'dev'],
    });
  });

  it('main: edge', () => {
    assert.deepEqual(imageVersion({ ...push, ref: 'refs/heads/main' }), { version: '5.0.0-edge.20261217160258', tags: ['edge'] });
  });

  it('a commit its branch moved past never takes dev or edge back', () => {
    assert.deepEqual(imageVersion({ ...push, isHead: false, ref: 'refs/heads/dev' }).tags, ['5.0.0-dev.20261217160258']);
    assert.deepEqual(imageVersion({ ...push, isHead: false, ref: 'refs/heads/main' }).tags, []);
  });

  it('a release or pre-release tag: its version, the tags are left to metadata-action', () => {
    assert.deepEqual(imageVersion({ ...push, ref: 'refs/tags/v5.0.0' }), { version: '5.0.0', tags: [] });
    assert.deepEqual(imageVersion({ ...push, ref: 'refs/tags/v5.1.0-rc.1' }), { version: '5.1.0-rc.1', tags: [] });
  });

  it('counts from the release a pre-release leads to', () => {
    assert.equal(imageVersion({ ...push, ref: 'refs/heads/dev', packageVersion: '5.1.0-rc.1' }).version, '5.1.0-dev.20261217160258');
  });

  it('refuses any other ref', () => {
    assert.throws(() => imageVersion({ ...push, ref: 'refs/heads/feat/x' }), /No image is published/);
    assert.throws(() => imageVersion({ ...push, ref: 'refs/pull/3/merge' }), /No image is published/);
  });
});
