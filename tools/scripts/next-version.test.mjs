import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { nextVersion } from './next-version.mjs';

describe('nextVersion', () => {
  it('bumps a release', () => {
    assert.equal(nextVersion('4.1.0', 'patch'), '4.1.1');
    assert.equal(nextVersion('4.1.3', 'minor'), '4.2.0');
    assert.equal(nextVersion('4.1.3', 'major'), '5.0.0');
  });

  it('turns a pre-release into the release it leads to, as npm does', () => {
    assert.equal(nextVersion('4.2.0-rc.1', 'patch'), '4.2.0');
    assert.equal(nextVersion('4.2.0-rc.1', 'minor'), '4.2.0');
    assert.equal(nextVersion('4.2.1-rc.1', 'minor'), '4.3.0');
    assert.equal(nextVersion('5.0.0-beta.2', 'major'), '5.0.0');
    assert.equal(nextVersion('5.1.0-beta.2', 'major'), '6.0.0');
  });

  it('takes an exact version, a pre-release included', () => {
    assert.equal(nextVersion('4.1.0', '4.2.0-rc.1'), '4.2.0-rc.1');
    assert.equal(nextVersion('4.2.0-rc.1', '4.2.0-rc.2'), '4.2.0-rc.2');
    assert.equal(nextVersion('4.1.0', '4.1.1'), '4.1.1');
  });

  it('refuses anything else', () => {
    assert.throws(() => nextVersion('4.1.0', undefined), /Expected major, minor, patch/);
    assert.throws(() => nextVersion('4.1.0', 'v4.2.0'), /Expected/);
    assert.throws(() => nextVersion('4.1.0', '4.2'), /Expected/);
    assert.throws(() => nextVersion('4.1.0', '4.2.0+build.1'), /Expected/);
    assert.throws(() => nextVersion('four', 'patch'), /not a semantic version/);
  });
});
