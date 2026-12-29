import assert from 'node:assert/strict';
import test, { describe } from 'node:test';

import { type ExpectedChange, sort } from './changes.ts';
import { differences } from './compare.ts';
import { isBefore, releasesBefore } from './versions.ts';

describe('the releases before the code under test', () => {
  const tags = ['v5.0.0', 'v5.10.0', 'v5.2.0', 'v5.2.0-rc.1', 'v4.9.0', 'nightly'];

  test('newest first, by number, without pre-releases and Firebase versions', () => {
    assert.deepEqual(releasesBefore(tags, [], '5.10.0'), ['5.10.0', '5.2.0', '5.0.0']);
  });

  test('not the release being built, nor a newer one than the fix of an older release', () => {
    assert.deepEqual(releasesBefore(tags, ['v5.10.0'], '5.10.0'), ['5.2.0', '5.0.0']);
    assert.deepEqual(releasesBefore(tags, [], '5.2.1'), ['5.2.0', '5.0.0']);
  });

  test('compares numbers, not text', () => {
    assert.equal(isBefore('5.2.0', '5.10.0'), true);
    assert.equal(isBefore('5.10.0', '5.2.0'), false);
    assert.equal(isBefore('5.2.0', '5.2.0'), false);
    assert.equal(isBefore('5.9.9', '6.0.0'), true);
  });
});

describe('what differs', () => {
  test('names the place, and tells changed, missing and added apart', () => {
    const before = { same: { a: 1 }, title: 'A', gone: 1, list: [1, 2], empty: null };
    const after = { same: { a: 1 }, title: 'B', new: 1, list: [1], empty: {} };
    assert.deepEqual(differences(before, after), [
      { path: 'title', kind: 'changed', before: 'A', after: 'B' },
      { path: 'gone', kind: 'missing', before: 1 },
      { path: 'list/1', kind: 'missing', before: 2 },
      { path: 'empty', kind: 'changed', before: null, after: {} },
      { path: 'new', kind: 'added', after: 1 },
    ]);
  });

  test('is expected only with a reason, from the releases before it, and has to be there', () => {
    const expected: ExpectedChange[] = [{ release: '5.2.0', why: 'renamed', matches: it => it.path === 'title' }];
    const found = differences({ title: 'A', text: 'A' }, { title: 'B', text: 'B' });
    const paths = (from: string) => sort(found, from, expected).unexpected.map(it => it.path);
    assert.deepEqual(paths('5.1.0'), ['text']);
    assert.deepEqual(paths('5.2.0'), ['title', 'text']);
    assert.equal(sort([], '5.1.0', expected).unseen.length, 1);
    assert.equal(sort([], '5.2.0', expected).unseen.length, 0);
  });
});
