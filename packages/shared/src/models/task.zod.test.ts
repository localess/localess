import { describe, expect, it } from 'vitest';

import { taskKindsFor } from './task.model.js';
import { zTaskCreate, zTaskImportCreate } from './task.zod.js';

describe('task requests', () => {
  it('refuses the retired kinds: every zip export and import, and the asset metadata', () => {
    for (const kind of ['CONTENT_EXPORT', 'ASSET_EXPORT', 'schema_export', 'translation_export', 'asset_regen_metadata']) {
      expect(zTaskCreate.safeParse({ kind }).success, kind).toBe(false);
    }
    for (const kind of ['ASSET_IMPORT', 'schema_import']) {
      expect(zTaskImportCreate.safeParse({ kind }).success, kind).toBe(false);
    }
    expect(zTaskImportCreate.safeParse({ kind: 'translation_import', type: 'translation-full' }).success).toBe(false);
  });

  it('a translate-locale task carries its params, typed, overwrite defaulting to false', () => {
    const params = { type: 'translation-translate', sourceLocale: 'en', targetLocale: 'de' };
    expect(zTaskCreate.parse({ kind: 'translation_translate', params })).toEqual({
      kind: 'translation_translate',
      params: { ...params, overwrite: false },
    });
    expect(zTaskCreate.safeParse({ kind: 'translation_translate', params: { sourceLocale: 'en', targetLocale: 'de' } }).success).toBe(
      false,
    );
    expect(zTaskCreate.safeParse({ kind: 'translation_translate', params: { ...params, type: 'translation-json-flat' } }).success).toBe(
      false,
    );
  });

  it('a translation import names its type and its locale', () => {
    const ok = (fields: object) => zTaskImportCreate.safeParse(fields).success;
    expect(ok({ kind: 'translation_import', type: 'translation-json-flat', locale: 'de' })).toBe(true);
    expect(ok({ kind: 'translation_import' })).toBe(false);
    expect(ok({ kind: 'translation_import', locale: 'de' })).toBe(false);
    expect(ok({ kind: 'translation_import', type: 'translation-json-flat' })).toBe(false);
    expect(ok({ kind: 'translation_import', type: 'translation-json-flat', locale: '' })).toBe(false);
    expect(ok({ kind: 'translation_import', type: 'translation-translate', locale: 'de' })).toBe(false);
  });
});

describe('task kinds by role', () => {
  it('each role may start its kinds', () => {
    expect(taskKindsFor({ role: 'editor' })).toEqual(['translation_translate']);
    expect(taskKindsFor({ role: 'developer' })).toEqual(['translation_import', 'translation_translate']);
    expect(taskKindsFor({ role: 'space_admin' })).toHaveLength(2);
    expect(taskKindsFor({ role: 'admin' })).toHaveLength(2);
    expect(taskKindsFor({ role: 'viewer' })).toEqual([]);
  });
});
