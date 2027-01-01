import { FormBuilder } from '@angular/forms';
import { AssetFileType, SchemaField, SchemaFieldKind } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { applyKindSettings, linkSettingsToKind } from './field-settings';

describe('applyKindSettings', () => {
  const fb = new FormBuilder();
  const formOf = (kind: SchemaFieldKind, field?: Partial<SchemaField>) => {
    const form = fb.group({});
    applyKindSettings(fb, form, kind, field as SchemaField | undefined);
    return form;
  };

  it.each([
    [SchemaFieldKind.TEXT, ['translatable', 'minLength', 'maxLength']],
    [SchemaFieldKind.TEXTAREA, ['translatable', 'minLength', 'maxLength']],
    [SchemaFieldKind.RICH_TEXT, ['translatable', 'minLength', 'maxLength']],
    [SchemaFieldKind.MARKDOWN, ['translatable', 'minLength', 'maxLength']],
    [SchemaFieldKind.NUMBER, ['translatable', 'minValue', 'maxValue']],
    [SchemaFieldKind.COLOR, ['translatable']],
    [SchemaFieldKind.DATE, ['translatable', 'minDate', 'maxDate']],
    [SchemaFieldKind.DATETIME, ['translatable', 'minDate', 'maxDate']],
    [SchemaFieldKind.BOOLEAN, ['translatable']],
    [SchemaFieldKind.OPTION, ['translatable', 'source']],
    [SchemaFieldKind.OPTIONS, ['translatable', 'minValues', 'maxValues', 'source']],
    [SchemaFieldKind.LINK, ['translatable']],
    [SchemaFieldKind.REFERENCE, ['path']],
    [SchemaFieldKind.REFERENCES, ['minValues', 'maxValues', 'path']],
    [SchemaFieldKind.ASSET, ['translatable', 'fileType']],
    [SchemaFieldKind.ASSETS, ['translatable', 'minValues', 'maxValues', 'fileType']],
    [SchemaFieldKind.SCHEMA, ['schemas']],
    [SchemaFieldKind.SCHEMAS, ['minValues', 'maxValues', 'schemas']],
  ])('gives a %s field its settings, and takes those of any kind before away', (kind, names) => {
    expect(Object.keys(formOf(kind).controls)).toEqual(names);
    for (const before of Object.values(SchemaFieldKind)) {
      const form = formOf(before);
      applyKindSettings(fb, form, kind);
      expect(Object.keys(form.controls).sort(), `after ${before}`).toEqual([...names].sort());
    }
  });

  it('reads the settings of a stored field, and the file type of one without as any', () => {
    expect(formOf(SchemaFieldKind.DATETIME, { translatable: true, minDate: '2026-01-01T09:00' } as SchemaField).value).toEqual({
      translatable: true,
      minDate: '2026-01-01T09:00',
      maxDate: null,
    });
    expect(formOf(SchemaFieldKind.ASSETS, { maxValues: 5 } as SchemaField).value).toMatchObject({
      maxValues: 5,
      fileType: AssetFileType.ANY,
    });
  });

  it('keeps what both kinds have, and brings the dates into the format of the new kind', () => {
    const form = formOf(SchemaFieldKind.DATE, { translatable: true, minDate: '2026-01-01', maxDate: '2026-12-31' } as SchemaField);

    applyKindSettings(fb, form, SchemaFieldKind.DATE);
    expect(form.value).toEqual({ translatable: true, minDate: '2026-01-01', maxDate: '2026-12-31' });
    applyKindSettings(fb, form, SchemaFieldKind.DATETIME);
    expect(form.value).toEqual({ translatable: true, minDate: '2026-01-01T00:00', maxDate: '2026-12-31T23:59' });
    applyKindSettings(fb, form, SchemaFieldKind.DATE);
    expect(form.value).toEqual({ translatable: true, minDate: '2026-01-01', maxDate: '2026-12-31' });
  });

  it('gives each new field a list of schemas of its own', () => {
    const [one, two] = [formOf(SchemaFieldKind.SCHEMAS), formOf(SchemaFieldKind.SCHEMAS)];
    expect(one.value).toMatchObject({ schemas: [] });
    expect(one.get('schemas')?.value).not.toBe(two.get('schemas')?.value);
  });
});

describe('linkSettingsToKind', () => {
  const fb = new FormBuilder();

  it('gives a stored field its settings, and those of any kind set later, however it is set', () => {
    const form = fb.group({ kind: [SchemaFieldKind.TEXT] });
    linkSettingsToKind(fb, form, { name: 'title', kind: SchemaFieldKind.TEXT, maxLength: 5 });
    expect(form.value).toEqual({ kind: SchemaFieldKind.TEXT, translatable: null, minLength: null, maxLength: 5 });

    form.controls.kind.setValue(SchemaFieldKind.NUMBER);
    expect(Object.keys(form.value)).toEqual(['kind', 'translatable', 'minValue', 'maxValue']);
    // Set again (a select does on any choice): what was typed stays.
    form.patchValue({ minValue: 3 } as object);
    form.controls.kind.setValue(SchemaFieldKind.NUMBER);
    expect(form.value).toMatchObject({ minValue: 3 });
  });
});
