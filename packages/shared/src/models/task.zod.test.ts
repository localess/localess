import { describe, expect, it } from 'vitest';

import { taskKindsFor } from './task.model.js';
import { zTaskCreate, zTaskImportCreate } from './task.zod.js';

describe('task requests', () => {
  it('refuses the retired content and asset kinds', () => {
    expect(zTaskCreate.safeParse({ kind: 'CONTENT_EXPORT' }).success).toBe(false);
    expect(zTaskCreate.safeParse({ kind: 'ASSET_EXPORT' }).success).toBe(false);
    expect(zTaskImportCreate.safeParse({ kind: 'ASSET_IMPORT' }).success).toBe(false);
  });

  it('a translation export takes no locale (the key-value export is a direct download)', () => {
    expect(zTaskCreate.safeParse({ kind: 'translation_export', locale: 'de' }).success).toBe(false);
    expect(zTaskCreate.safeParse({ kind: 'translation_export' }).success).toBe(true);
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
    expect(zTaskCreate.safeParse({ kind: 'translation_translate', params: { ...params, type: 'translation-full' } }).success).toBe(false);
  });

  it('a translation import names its type: translation-full, or translation-json-flat with its locale', () => {
    const ok = (fields: object) => zTaskImportCreate.safeParse(fields).success;
    expect(ok({ kind: 'translation_import', type: 'translation-full' })).toBe(true);
    expect(ok({ kind: 'translation_import', type: 'translation-json-flat', locale: 'de' })).toBe(true);
    expect(ok({ kind: 'schema_import' })).toBe(true);
    expect(ok({ kind: 'translation_import' })).toBe(false);
    expect(ok({ kind: 'translation_import', type: 'translation-json-flat' })).toBe(false);
    expect(ok({ kind: 'translation_import', type: 'translation-full', locale: 'de' })).toBe(false);
    expect(ok({ kind: 'translation_import', type: 'translation-translate' })).toBe(false);
    expect(ok({ kind: 'translation_import', format: 'full' })).toBe(false);
    expect(ok({ kind: 'schema_import', type: 'translation-full' })).toBe(false);
    expect(ok({ kind: 'schema_import', locale: 'de' })).toBe(false);
  });
});

describe('task kinds by role', () => {
  it('each role may start its kinds', () => {
    expect(taskKindsFor({ role: 'editor' })).toEqual(['translation_translate']);
    expect(taskKindsFor({ role: 'developer' })).toEqual([
      'schema_export',
      'schema_import',
      'translation_export',
      'translation_import',
      'translation_translate',
    ]);
    expect(taskKindsFor({ role: 'space_admin' })).toHaveLength(6);
    expect(taskKindsFor({ role: 'admin' })).toHaveLength(6);
    expect(taskKindsFor({ role: 'viewer' })).toEqual([]);
  });
});
