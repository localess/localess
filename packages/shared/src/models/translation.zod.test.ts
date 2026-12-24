import { describe, expect, it } from 'vitest';

import { isTranslationKey, TRANSLATION_VALUE_MAX_LENGTH } from './translation.model.js';
import {
  zTranslationFile,
  zTranslationFlatFile,
  zTranslationKeysDelete,
  zTranslationValue,
  zTranslationValuesCreate,
  zTranslationValuesUpdate,
} from './translation.zod.js';

describe('zTranslationValuesCreate / zTranslationValuesUpdate', () => {
  it.each([zTranslationValuesCreate, zTranslationValuesUpdate])('accepts values, and none', schema => {
    expect(schema.safeParse({ values: { 'nav.home': 'Home' } }).success).toBe(true);
    expect(schema.safeParse({ values: {} }).success).toBe(true);
  });

  it.each([zTranslationValuesCreate, zTranslationValuesUpdate])('refuses an empty, too long or non-string value', schema => {
    expect(schema.safeParse({ values: { k: '' } }).success).toBe(false);
    expect(schema.safeParse({ values: { k: 'x'.repeat(TRANSLATION_VALUE_MAX_LENGTH + 1) } }).success).toBe(false);
    expect(schema.safeParse({ values: { k: 1 } }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('ignores an unknown field (tolerant, like the files)', () => {
    expect(zTranslationValuesCreate.safeParse({ values: {}, dryRun: true }).success).toBe(true);
  });
});

describe('zTranslationKeysDelete', () => {
  it('accepts keys whatever their form', () => {
    expect(zTranslationKeysDelete.safeParse({ keys: ['nav.home', 'legacy key'] }).success).toBe(true);
  });

  it('refuses no keys, an empty key or a non-string', () => {
    expect(zTranslationKeysDelete.safeParse({ keys: [] }).success).toBe(false);
    expect(zTranslationKeysDelete.safeParse({ keys: [''] }).success).toBe(false);
    expect(zTranslationKeysDelete.safeParse({ keys: [1] }).success).toBe(false);
  });
});

describe('isTranslationKey', () => {
  it.each(['nav.home', 'a1', 'Btn_ok-label.v2', 'x'.repeat(150)])('accepts %s', key => {
    expect(isTranslationKey(key)).toBe(true);
  });

  it.each(['', 'a', 'has space', 'trailing.', '1st', '.dot', 'line\nbreak', 'ünicode', 'x'.repeat(151)])('refuses %j', key => {
    expect(isTranslationKey(key)).toBe(false);
  });
});

describe('zTranslationValue', () => {
  it('accepts up to the limit and refuses longer values', () => {
    expect(zTranslationValue.safeParse('x'.repeat(TRANSLATION_VALUE_MAX_LENGTH)).success).toBe(true);
    expect(zTranslationValue.safeParse('x'.repeat(TRANSLATION_VALUE_MAX_LENGTH + 1)).success).toBe(false);
  });

  it('is the limit of every value in import files and the Management API actions', () => {
    const long = 'x'.repeat(TRANSLATION_VALUE_MAX_LENGTH + 1);
    expect(zTranslationFile.safeParse([{ id: 'k', locales: { en: long } }]).success).toBe(false);
    expect(zTranslationFlatFile.safeParse({ k: long }).success).toBe(false);
    expect(zTranslationValuesCreate.safeParse({ values: { k: long } }).success).toBe(false);
  });
});

describe('zTranslationFile', () => {
  it('reads files exported with a type, which is ignored', () => {
    const parsed = zTranslationFile.parse([{ id: 'k', type: 'STRING', locales: { en: 'v' } }]);
    expect(parsed).toEqual([{ id: 'k', locales: { en: 'v' } }]);
  });
});
