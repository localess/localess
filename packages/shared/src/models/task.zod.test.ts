import { describe, expect, it } from 'vitest';

import { taskKindsFor } from './task.model.js';
import { zTaskImportCreate } from './task.zod.js';

describe('task requests', () => {
  it('refuses the retired kinds: every zip export and import, the asset metadata, Translate Locale', () => {
    const fields = { type: 'translation-json-flat', locale: 'de' };
    for (const kind of ['ASSET_IMPORT', 'schema_import', 'schema_export', 'asset_regen_metadata', 'translation_translate']) {
      expect(zTaskImportCreate.safeParse({ kind, ...fields }).success, kind).toBe(false);
    }
    expect(zTaskImportCreate.safeParse({ kind: 'translation_import', type: 'translation-full' }).success).toBe(false);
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
    for (const role of ['developer', 'space_admin', 'admin'] as const) expect(taskKindsFor({ role })).toEqual(['translation_import']);
    for (const role of ['editor', 'viewer'] as const) expect(taskKindsFor({ role })).toEqual([]);
  });
});
