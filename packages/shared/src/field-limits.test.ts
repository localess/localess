import { describe, expect, it } from 'vitest';

import { dateLimitBroken, entryLimitBroken, entryLimits, isListField, SchemaListField } from './field-limits.js';
import { Schema, SchemaField, SchemaFieldKind, SchemaType } from './models/schema.model.js';

const NONE = new Map<string, Schema>();

describe('entryLimits', () => {
  const gallery: SchemaListField = { name: 'gallery', kind: SchemaFieldKind.ASSETS, minValues: 2, maxValues: 5 };

  it('are the field’s own, and a limit of 0 is none', () => {
    expect(entryLimits(gallery, NONE)).toEqual({ min: 2, max: 5 });
    expect(entryLimits({ ...gallery, minValues: 0, maxValues: 0 }, NONE)).toEqual({});
    expect(entryLimits({ name: 'gallery', kind: SchemaFieldKind.ASSETS }, NONE)).toEqual({});
  });

  it('have no minimum while nothing can be added anew, and keep the maximum', () => {
    const body: SchemaListField = { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['old', 'new'], minValues: 2, maxValues: 5 };
    const schemas = (...deprecated: string[]) =>
      new Map(
        ['old', 'new'].map(name => [name, { id: name, name, type: SchemaType.NODE, deprecated: deprecated.includes(name) } as Schema]),
      );

    expect(entryLimits({ ...gallery, deprecated: true }, NONE)).toEqual({ max: 5 });
    expect(entryLimits(body, schemas('old'))).toEqual({ min: 2, max: 5 });
    expect(entryLimits(body, schemas('old', 'new'))).toEqual({ max: 5 });
  });
});

describe('entryLimitBroken', () => {
  it.each([
    [1, 'min'],
    [2, undefined],
    [5, undefined],
    [6, 'max'],
  ])('%d of 2 to 5: %s', (count, broken) => {
    expect(entryLimitBroken(count, { min: 2, max: 5 })).toBe(broken);
  });

  it('is none of an empty list, nor without limits', () => {
    expect(entryLimitBroken(0, { min: 2, max: 5 })).toBeUndefined();
    expect(entryLimitBroken(99, {})).toBeUndefined();
  });
});

describe('dateLimitBroken', () => {
  it.each([
    ['2025-12-31', 'min'],
    ['2026-01-01', undefined],
    ['2026-12-31', undefined],
    ['2027-01-01', 'max'],
  ])('a date of 2026: %s, %s', (value, broken) => {
    expect(dateLimitBroken(value, { minDate: '2026-01-01', maxDate: '2026-12-31' })).toBe(broken);
  });

  it.each([
    ['2026-05-05T08:59', 'min'],
    ['2026-05-05T09:00', undefined],
    ['2026-05-05T18:00', undefined],
    ['2026-05-05T18:00:00', undefined],
    ['2026-05-05T18:00:01', 'max'],
    ['2026-05-05T18:01', 'max'],
  ])('a date-time of one day’s opening hours: %s, %s', (value, broken) => {
    expect(dateLimitBroken(value, { minDate: '2026-05-05T09:00', maxDate: '2026-05-05T18:00' })).toBe(broken);
  });

  it.each([undefined, null, '', 20260505])('is none of %s', value => {
    expect(dateLimitBroken(value, { minDate: '2026-01-01', maxDate: '2026-01-02' })).toBeUndefined();
  });

  it('is none without limits, or with emptied ones', () => {
    expect(dateLimitBroken('1900-01-01', {})).toBeUndefined();
    expect(dateLimitBroken('1900-01-01', { minDate: '', maxDate: '' })).toBeUndefined();
  });
});

describe('isListField', () => {
  it('is true of the four kinds that hold a list', () => {
    const lists = Object.values(SchemaFieldKind).filter(kind => isListField({ name: 'field', kind } as SchemaField));
    expect(lists.sort()).toEqual(['assets', 'options', 'references', 'schemas']);
  });
});
