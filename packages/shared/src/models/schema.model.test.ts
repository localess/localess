import { describe, expect, it } from 'vitest';

import {
  assetFieldFileType,
  AssetFileType,
  type Deprecatable,
  hasOnlyDeprecatedChoices,
  isFieldRequired,
  isReservedSchemaName,
  type Schema,
  type SchemaExport,
  type SchemaField,
  SchemaFieldKind,
  schemaFieldRangeProblems,
  SchemaType,
  schemaTypeName,
  schemaTypeNameClash,
  storedField,
  storedSettings,
} from './schema.model.js';

describe('schemaFieldRangeProblems', () => {
  it('finds a minimum above its maximum and a negative length or count', () => {
    expect(schemaFieldRangeProblems({ minLength: 5, maxLength: 3 })).toEqual([
      { kind: 'order', key: 'minLength', message: 'Field minLength (5) is greater than maxLength (3): no value can satisfy both' },
    ]);
    expect(schemaFieldRangeProblems({ minValue: 10, maxValue: 1 }).map(it => it.kind)).toEqual(['order']);
    expect(schemaFieldRangeProblems({ minValues: 3, maxValues: 1 }).map(it => it.key)).toEqual(['minValues']);
    expect(schemaFieldRangeProblems({ minLength: -1, maxValues: -2 }).map(it => [it.kind, it.key])).toEqual([
      ['negative', 'minLength'],
      ['negative', 'maxValues'],
    ]);
  });
  it('finds a length or a count that is not a whole number, and takes a fractional NUMBER limit', () => {
    expect(schemaFieldRangeProblems({ minValues: 1.5, maxLength: 2.5 }).map(it => [it.kind, it.key])).toEqual([
      ['fraction', 'maxLength'],
      ['fraction', 'minValues'],
    ]);
    expect(schemaFieldRangeProblems({ minValues: 1.5 })[0].message).toBe('Field minValues (1.5) is not a whole number');
    expect(schemaFieldRangeProblems({ minValue: 0.5, maxValue: 1.5 })).toEqual([]);
  });

  it('takes equal bounds, one bound alone, negative numbers as values, and no number at all', () => {
    expect(schemaFieldRangeProblems({ minLength: 3, maxLength: 3 })).toEqual([]);
    expect(schemaFieldRangeProblems({ maxLength: 3 })).toEqual([]);
    expect(schemaFieldRangeProblems({ minValue: -10, maxValue: -1 })).toEqual([]);
    expect(schemaFieldRangeProblems({ minLength: null, maxLength: '' })).toEqual([]);
  });

  it('finds an earliest date after the latest', () => {
    expect(schemaFieldRangeProblems({ kind: SchemaFieldKind.DATE, minDate: '2026-02-01', maxDate: '2026-01-31' })).toEqual([
      {
        kind: 'order',
        key: 'minDate',
        message: 'Field minDate (2026-02-01) is after maxDate (2026-01-31): no value can satisfy both',
      },
    ]);
    const time = { kind: SchemaFieldKind.DATETIME, minDate: '2026-02-01T10:30' };
    expect(schemaFieldRangeProblems({ ...time, maxDate: '2026-02-01T10:29' }).map(it => it.kind)).toEqual(['order']);
    expect(schemaFieldRangeProblems({ ...time, maxDate: '2026-02-01T10:30' })).toEqual([]);
  });

  it.each([
    [SchemaFieldKind.DATE, '2026-02-30', 'Field minDate (2026-02-30) is not a date (YYYY-MM-DD)'],
    [SchemaFieldKind.DATE, '2026-02-01T10:30', 'Field minDate (2026-02-01T10:30) is not a date (YYYY-MM-DD)'],
    [SchemaFieldKind.DATE, 'today', 'Field minDate (today) is not a date (YYYY-MM-DD)'],
    [SchemaFieldKind.DATETIME, '2026-02-01', 'Field minDate (2026-02-01) is not a datetime (YYYY-MM-DDTHH:mm)'],
    [SchemaFieldKind.DATETIME, '2026-02-01T24:00', 'Field minDate (2026-02-01T24:00) is not a datetime (YYYY-MM-DDTHH:mm)'],
    [SchemaFieldKind.DATETIME, '2026-02-01T10:30Z', 'Field minDate (2026-02-01T10:30Z) is not a datetime (YYYY-MM-DDTHH:mm)'],
  ])('finds a limit of a %s that is none: %s', (kind, minDate, message) => {
    expect(schemaFieldRangeProblems({ kind, minDate, maxDate: '1999-01-01' })).toContainEqual({ kind: 'format', key: 'minDate', message });
  });

  it('takes one date alone, a leap day, an emptied date, and looks at no other kind', () => {
    expect(schemaFieldRangeProblems({ kind: SchemaFieldKind.DATE, minDate: '2028-02-29' })).toEqual([]);
    expect(schemaFieldRangeProblems({ kind: SchemaFieldKind.DATE, minDate: '', maxDate: null })).toEqual([]);
    expect(schemaFieldRangeProblems({ kind: SchemaFieldKind.TEXT, minDate: 'today' })).toEqual([]);
  });
});

describe('isFieldRequired and hasOnlyDeprecatedChoices', () => {
  const colors = (...values: { value: string; deprecated?: boolean }[]) =>
    byName({ id: 'colors', type: SchemaType.ENUM, values: values.map(it => ({ name: it.value, ...it })) });
  const byName = (...schemas: SchemaExport[]) => new Map(schemas.map(it => [it.id, { ...it, name: it.id } as Schema]));
  const required = (field: object, schemas = byName()) => isFieldRequired({ required: true, ...field }, schemas);

  it('requires no value of a deprecated field', () => {
    expect(required({})).toBe(true);
    expect(required({ required: false })).toBe(false);
    expect(required({ deprecated: false })).toBe(true);
    expect(required({ deprecated: true })).toBe(false);
  });

  it.each([SchemaFieldKind.OPTION, SchemaFieldKind.OPTIONS])('requires no %s whose values are all deprecated', kind => {
    const field = { kind, source: 'colors' };
    expect(required(field, colors({ value: 'red', deprecated: true }, { value: 'blue', deprecated: true }))).toBe(false);
    expect(required(field, colors({ value: 'red', deprecated: true }, { value: 'blue' }))).toBe(true);
    // Another problem, which deprecating did not make.
    expect(required(field, colors())).toBe(true);
    expect(required(field)).toBe(true);
    // The enum itself: its fields keep working.
    expect(
      required(field, byName({ id: 'colors', type: SchemaType.ENUM, deprecated: true, values: [{ name: 'Red', value: 'red' }] })),
    ).toBe(true);
  });

  it.each([SchemaFieldKind.SCHEMA, SchemaFieldKind.SCHEMAS])('requires no %s whose schemas are all deprecated', kind => {
    const nodes = (card: boolean) =>
      byName({ id: 'banner', type: SchemaType.NODE, deprecated: true }, { id: 'card', type: SchemaType.NODE, deprecated: card });
    expect(required({ kind, schemas: ['banner', 'card'] }, nodes(true))).toBe(false);
    expect(required({ kind, schemas: ['banner', 'card'] }, nodes(false))).toBe(true);
    expect(required({ kind, schemas: ['banner', 'gone'] }, nodes(true))).toBe(true);
    expect(required({ kind, schemas: [] }, nodes(true))).toBe(true);
  });

  it('says nothing of a kind without choices', () => {
    expect(hasOnlyDeprecatedChoices({ kind: SchemaFieldKind.TEXT }, byName())).toBe(false);
  });
});

describe('schemaTypeName', () => {
  it('takes -, _ and . as word separators, every word and the name starting upper case', () => {
    for (const name of ['hero-banner', 'hero_banner', 'hero.banner', 'heroBanner', 'HeroBanner'])
      expect(schemaTypeName(name), name).toBe('HeroBanner');
    expect(schemaTypeName('blog.post-item')).toBe('BlogPostItem');
    expect(schemaTypeName('HTMLBlock')).toBe('HTMLBlock');
    expect(schemaTypeName('page2')).toBe('Page2');
  });

  it('finds another name taking the same type name, never the name itself', () => {
    expect(schemaTypeNameClash('hero-banner', ['Page', 'HeroBanner'])).toBe('HeroBanner');
    expect(schemaTypeNameClash('button', ['Button'])).toBe('Button');
    expect(schemaTypeNameClash('HeroBanner', ['HeroBanner', 'Page'])).toBeUndefined();
  });

  it('finds one that differs only in case, which a file system may take for the same file', () => {
    expect(schemaTypeNameClash('HtmlBlock', ['Page', 'HTMLBlock'])).toBe('HTMLBlock');
    expect(schemaTypeNameClash('herocard', ['hero-card'])).toBe('hero-card');
    expect(schemaTypeNameClash('herocard', ['herocard', 'hero-cards'])).toBeUndefined();
  });

  it('reserves the names whose type name starts with Localess, and no other', () => {
    for (const name of ['localess', 'Localess', 'localess-hero', 'localess_hero', 'localessHero', 'LocalessContent'])
      expect(isReservedSchemaName(name), name).toBe(true);
    for (const name of ['content', 'content-data', 'Assets', 'links', 'locales-switcher', 'localesSection', 'my-localess'])
      expect(isReservedSchemaName(name), name).toBe(false);
  });
});

describe('assetFieldFileType', () => {
  it('reads fileType, what the schema editor saves', () => {
    expect(assetFieldFileType({ name: 'image', kind: SchemaFieldKind.ASSET, fileType: AssetFileType.IMAGE })).toBe(AssetFileType.IMAGE);
    expect(assetFieldFileType({ name: 'files', kind: SchemaFieldKind.ASSETS, fileType: AssetFileType.VIDEO })).toBe(AssetFileType.VIDEO);
  });

  it('is ANY when unset', () => {
    expect(assetFieldFileType({ name: 'image', kind: SchemaFieldKind.ASSET })).toBe(AssetFileType.ANY);
  });
});

describe('storedSettings', () => {
  it('drops a deprecation that is off with its message, and leaves the given one as it was', () => {
    const off = { name: 'a', deprecated: false, deprecatedDescription: 'Use b' };
    expect(storedSettings(off)).toEqual({ name: 'a' });
    expect(off.deprecatedDescription).toBe('Use b');
    const on = { name: 'a', deprecated: true, deprecatedDescription: 'Use b' };
    expect(storedSettings(on)).toEqual(on);
  });

  it('drops emptied texts and lists: they are the same as none', () => {
    const empty = { displayName: '', description: '', previewField: '', labels: [], deprecated: true, deprecatedDescription: '' };
    expect(Object.keys(storedSettings(empty))).toEqual(['deprecated']);
    const set = { displayName: 'A', description: 'B', previewField: 'c', labels: ['d'] };
    expect(storedSettings<typeof set & Deprecatable>(set)).toEqual(set);
  });
});

describe('storedField', () => {
  const title = { name: 'title', kind: SchemaFieldKind.TEXT } as const;

  it('keeps only the switches that are on: off is the same as left out', () => {
    const off = { ...title, required: false, translatable: false, deprecated: false, deprecatedDescription: 'Use lead' };
    expect(storedField(off)).toEqual(title);
    expect(off.required).toBe(false);
    const on = { ...title, required: true, translatable: true };
    expect(storedField(on)).toEqual(on);
  });

  it('keeps no required of a deprecated field, and everything else', () => {
    const deprecated = { ...title, translatable: true, maxLength: 5, deprecated: true, deprecatedDescription: 'Use lead' };
    expect(storedField({ ...deprecated, required: true })).toEqual(deprecated);
  });

  it('keeps no file type that is any file, nor an emptied text', () => {
    const files = { name: 'files', kind: SchemaFieldKind.ASSETS, maxValues: 3 } as const;
    expect(storedField({ ...files, fileType: AssetFileType.ANY, displayName: '' })).toEqual(files);
    expect(storedField({ ...files, fileType: AssetFileType.IMAGE })).toEqual({ ...files, fileType: AssetFileType.IMAGE });
    const related = { name: 'related', kind: SchemaFieldKind.REFERENCES } as const;
    expect(Object.keys(storedField({ ...related, path: '' }))).toEqual(['name', 'kind']);
  });

  it('keeps every other setting, also a limit of 0', () => {
    const fields = [
      { name: 'size', kind: SchemaFieldKind.OPTIONS, source: 'Size', minValues: 0, maxValues: 2 },
      { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] },
      { name: 'day', kind: SchemaFieldKind.DATE, minDate: '2026-01-01' },
      { name: 'count', kind: SchemaFieldKind.NUMBER, minValue: 0 },
    ] as const satisfies readonly unknown[];
    for (const field of fields) expect(storedField(field as unknown as SchemaField)).toEqual(field);
  });
});
