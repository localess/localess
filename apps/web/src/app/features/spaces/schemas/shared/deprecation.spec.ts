import { SchemaType } from '@localess/shared';

import { schemaLeft, valueLeft, withoutIdleDeprecation } from './deprecation';

describe('what a deprecated one still waits for', () => {
  it('counts the documents of a field or a value', () => {
    expect([2, 1, 0].map(valueLeft)).toEqual(['2 documents left', '1 document left', 'Not used any more, can be deleted']);
  });

  it('names the documents and the fields of a schema, one badge each', () => {
    expect(schemaLeft(SchemaType.NODE, { documents: 3, fields: 1 })).toEqual(['3 documents left', 'Allowed in 1 field']);
    expect(schemaLeft(SchemaType.NODE, { documents: 0, fields: 2 })).toEqual(['No documents left', 'Allowed in 2 fields']);
    expect(schemaLeft(SchemaType.ROOT, { documents: 1, fields: 0 })).toEqual(['1 document left']);
    expect(schemaLeft(SchemaType.ENUM, { documents: 0, fields: 2 })).toEqual(['Used by 2 fields']);
    expect(schemaLeft(SchemaType.ENUM, { documents: 0, fields: 0 })).toEqual(['Not used any more, can be deleted']);
  });
});

describe('withoutIdleDeprecation', () => {
  it('drops both keys once it is off, and leaves the given one as it was', () => {
    const off = { name: 'a', deprecated: false, deprecatedDescription: 'Use b' };
    expect(withoutIdleDeprecation(off)).toEqual({ name: 'a' });
    expect(off.deprecatedDescription).toBe('Use b');
    const on = { name: 'a', deprecated: true, deprecatedDescription: 'Use b' };
    expect(withoutIdleDeprecation(on)).toEqual(on);
  });
});
