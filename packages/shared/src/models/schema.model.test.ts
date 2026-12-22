import { describe, expect, it } from 'vitest';

import {
  assetFieldFileType,
  AssetFileType,
  isReservedSchemaName,
  SchemaFieldKind,
  schemaFieldRangeProblems,
  schemaTypeName,
  schemaTypeNameClash,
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
