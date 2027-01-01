import { FormBuilder } from '@angular/forms';
import { AssetFileType, SchemaField, SchemaFieldKind } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { applyKindSettings, linkRequiredToDeprecated } from './field-settings';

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

describe('linkRequiredToDeprecated', () => {
  const formOf = (required: boolean | null, deprecated: boolean | null) => {
    const form = new FormBuilder().group({ required: [required], deprecated: [deprecated] });
    linkRequiredToDeprecated(form);
    return form;
  };

  it('turns Required off for as long as the field is deprecated, and back to what it was', () => {
    const form = formOf(true, null);
    expect(form.controls.required.enabled).toBe(true);

    form.controls.deprecated.setValue(true);
    expect(form.controls.required.disabled).toBe(true);
    expect(form.getRawValue()).toEqual({ required: false, deprecated: true });
    // A second change while it is on does not forget it.
    form.controls.deprecated.setValue(true);

    form.controls.deprecated.setValue(false);
    expect(form.controls.required.enabled).toBe(true);
    expect(form.value).toEqual({ required: true, deprecated: false });
  });

  it('leaves an optional field optional', () => {
    const form = formOf(null, false);
    form.controls.deprecated.setValue(true);
    form.controls.deprecated.setValue(false);
    expect(form.value.required).toBeNull();
  });

  it('starts so for a field that is deprecated already', () => {
    const form = formOf(true, true);
    expect(form.controls.required.disabled).toBe(true);
    expect(form.controls.required.value).toBe(false);
  });
});
