import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { SchemaField, SchemaFieldKind, SchemaType } from './schema.model.js';
import {
  schemaFieldSchema,
  zSchemaCreate,
  zSchemaExportArraySchema,
  zSchemaName,
  zSchemaPush,
  zSchemaRename,
  zSchemaUpdate,
} from './schema.zod.js';

const valid = [
  {
    id: 'Button',
    type: 'node',
    displayName: 'Button',
    fields: [
      { name: 'label', kind: 'text', required: true, maxLength: 50 },
      { name: 'kind', kind: 'option', source: 'ButtonType' },
    ],
  },
  { id: 'ButtonType', type: 'enum', values: [{ name: 'Primary', value: 'primary' }] },
];

describe('zSchemaExportArraySchema', () => {
  it('accepts a valid export array', () => {
    expect(zSchemaExportArraySchema.safeParse(valid).success).toBe(true);
  });
  it('rejects unknown field kinds inside fields', () => {
    const bad = [{ id: 'A1', type: 'node', fields: [{ name: 'x1', kind: 'NOPE' }] }];
    expect(zSchemaExportArraySchema.safeParse(bad).success).toBe(false);
  });
  it('rejects OPTION fields without source', () => {
    const bad = [{ id: 'A1', type: 'node', fields: [{ name: 'x1', kind: 'option' }] }];
    expect(zSchemaExportArraySchema.safeParse(bad).success).toBe(false);
  });
  it('rejects invalid schema ids', () => {
    expect(zSchemaExportArraySchema.safeParse([{ id: '1Bad', type: 'node' }]).success).toBe(false);
    expect(zSchemaExportArraySchema.safeParse([{ id: 'x', type: 'node' }]).success).toBe(false); // min 2
  });
  it('rejects reserved schema ids', () => {
    expect(zSchemaExportArraySchema.safeParse([{ id: 'LocalessContentData', type: 'node' }]).success).toBe(false);
    expect(zSchemaExportArraySchema.safeParse([{ id: 'localess-content-data', type: 'node' }]).success).toBe(false);
  });
  it('rejects reserved and malformed field names', () => {
    const reserved = [{ id: 'A1', type: 'node', fields: [{ name: '_id', kind: 'text' }] }];
    expect(zSchemaExportArraySchema.safeParse(reserved).success).toBe(false);
    const i18n = [{ id: 'A1', type: 'node', fields: [{ name: 'title_i18n_x', kind: 'text' }] }];
    expect(zSchemaExportArraySchema.safeParse(i18n).success).toBe(false);
    const pascal = [{ id: 'A1', type: 'node', fields: [{ name: 'Title', kind: 'text' }] }];
    expect(zSchemaExportArraySchema.safeParse(pascal).success).toBe(false);
  });
  it('refuses a very long field name at once', () => {
    const field = (name: string) => ({ name, kind: SchemaFieldKind.TEXT });
    const accepts = (name: string) =>
      zSchemaExportArraySchema.safeParse([{ id: 'page', type: SchemaType.ROOT, fields: [field(name)] }]).success;
    const start = performance.now();
    expect(accepts(`${'a'.repeat(200_000)}!`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(['ab', 'a1', 'heroTitle', 'hero_title2', 'a'.repeat(50)].map(accepts)).toEqual([true, true, true, true, true]);
    expect(accepts('a'.repeat(51))).toBe(false);
    expect(['a', 'Ab', '1a', 'a_', 'a-b'].map(accepts)).toEqual([false, false, false, false, false]);
  });

  it('takes a display name of a field up to 50 characters', () => {
    const accepts = (length: number) =>
      zSchemaExportArraySchema.safeParse([
        { id: 'page', type: SchemaType.ROOT, fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, displayName: 'x'.repeat(length) }] },
      ]).success;
    expect([50, 51].map(accepts)).toEqual([true, false]);
  });

  it('enforces length limits', () => {
    const longName = [{ id: 'A1', type: 'node', displayName: 'x'.repeat(51) }];
    expect(zSchemaExportArraySchema.safeParse(longName).success).toBe(false);
  });
});

describe('zSchemaPush', () => {
  it('keeps a deprecated field and its message, of every kind', () => {
    const field = { name: 'old', kind: 'text', deprecated: true, deprecatedDescription: 'Use title' };
    const push = (it: object) => zSchemaPush.safeParse({ schemas: [{ id: 'page', type: 'root', fields: [it] }] });

    expect(push(field).data?.schemas[0]).toMatchObject({ fields: [field] });
    expect(push({ ...field, kind: 'schemas', schemas: ['card'] }).data?.schemas[0]).toMatchObject({ fields: [{ deprecated: true }] });
    expect(push({ ...field, deprecatedDescription: 'x'.repeat(251) }).success).toBe(false);
    expect(push({ ...field, deprecated: 'yes' }).success).toBe(false);
  });

  it('keeps a deprecated schema of every type, and a deprecated enum value', () => {
    const deprecation = { deprecated: true, deprecatedDescription: 'Use article' };
    const values = [{ name: 'Red', value: 'red', ...deprecation }];
    const schemas = [
      { id: 'page', type: 'root', ...deprecation },
      { id: 'card', type: 'node', ...deprecation },
      { id: 'colors', type: 'enum', ...deprecation, values },
    ];
    expect(zSchemaPush.safeParse({ schemas }).data?.schemas).toEqual(schemas);
    expect(zSchemaUpdate.safeParse({ ...deprecation, values }).data).toEqual({
      ...deprecation,
      values,
    });

    const long = { deprecatedDescription: 'x'.repeat(251) };
    expect(zSchemaPush.safeParse({ schemas: [{ ...schemas[0], ...long }] }).success).toBe(false);
    expect(zSchemaUpdate.safeParse(long).success).toBe(false);
    expect(zSchemaUpdate.safeParse({ values: [{ name: 'Red', value: 'red', ...long }] }).success).toBe(false);
  });

  it('accepts a list of schemas, an empty one included', () => {
    expect(zSchemaPush.safeParse({ schemas: [] }).success).toBe(true);
    expect(zSchemaPush.safeParse({ schemas: valid }).success).toBe(true);
  });
  it('refuses the old type and dryRun keys (a strict body)', () => {
    expect(zSchemaPush.safeParse({ type: 'upsert', schemas: [] }).success).toBe(false);
    expect(zSchemaPush.safeParse({ dryRun: true, schemas: [] }).success).toBe(false);
  });
  it('rejects SCHEMA/SCHEMAS fields that allow no schema', () => {
    const withField = (field: object) => ({ schemas: [{ id: 'Page', type: 'root', fields: [field] }] });

    expect(zSchemaPush.safeParse(withField({ name: 'hero', kind: 'schema' })).success).toBe(false);
    expect(zSchemaPush.safeParse(withField({ name: 'blocks', kind: 'schemas', schemas: [] })).success).toBe(false);
    expect(zSchemaPush.safeParse(withField({ name: 'blocks', kind: 'schemas', schemas: ['Button'] })).success).toBe(true);
  });
  it('strips translatable from REFERENCE/REFERENCES/SCHEMA/SCHEMAS fields, keeping it elsewhere', () => {
    const parsed = zSchemaPush.parse({
      schemas: [
        {
          id: 'Page',
          type: 'root',
          fields: [
            { name: 'author', kind: 'reference', translatable: true },
            { name: 'related', kind: 'references', translatable: true },
            { name: 'hero', kind: 'schema', schemas: ['Button'], translatable: true },
            { name: 'blocks', kind: 'schemas', schemas: ['Button'], translatable: true },
            { name: 'title', kind: 'text', translatable: true },
          ],
        },
      ],
    });
    const fields = (parsed.schemas[0] as { fields: Record<string, unknown>[] }).fields;

    expect(fields.slice(0, 4).map(it => 'translatable' in it)).toEqual([false, false, false, false]);
    expect(fields[4]['translatable']).toBe(true);
  });
  it('rejects a range no value can satisfy, at the property', () => {
    const result = zSchemaPush.safeParse({
      schemas: [{ id: 'Page', type: 'root', fields: [{ name: 'title', kind: 'text', minLength: 5, maxLength: 3 }] }],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map(it => [it.path, it.message])).toEqual([
      [['schemas', 0, 'fields', 0, 'minLength'], 'Field minLength (5) is greater than maxLength (3): no value can satisfy both'],
    ]);
  });
  it('rejects a length or a count that is not a whole number, at the property', () => {
    const result = zSchemaPush.safeParse({
      schemas: [{ id: 'Page', type: 'root', fields: [{ name: 'tags', kind: 'options', source: 'Tags', minValues: 1.5 }] }],
    });

    expect(result.error?.issues.map(it => [it.path, it.message])).toEqual([
      [['schemas', 0, 'fields', 0, 'minValues'], 'Field minValues (1.5) is not a whole number'],
    ]);
  });
  it.each([
    { name: 'related', kind: 'references', path: 'blog', minValues: 1, maxValues: 3 },
    { name: 'gallery', kind: 'assets', fileType: 'image', minValues: 1, maxValues: 5 },
    { name: 'body', kind: 'schemas', schemas: ['banner'], minValues: 1, maxValues: 4 },
    { name: 'day', kind: 'date', minDate: '2026-01-01', maxDate: '2026-12-31' },
    { name: 'starts', kind: 'datetime', minDate: '2026-01-01T08:00', maxDate: '2026-12-31T18:00' },
  ])('keeps the limits of a $kind field', field => {
    const schemas = [{ id: 'Page', type: 'root', fields: [field] }];
    expect(zSchemaPush.parse({ schemas }).schemas).toEqual(schemas);
    expect(zSchemaExportArraySchema.parse(schemas)).toEqual(schemas);
    expect(zSchemaUpdate.parse({ fields: [field] }).fields).toEqual([field]);
  });
  it('drops limits from a field that holds one value', () => {
    const fields = [
      { name: 'author', kind: 'reference', minValues: 1, maxValues: 3 },
      { name: 'title', kind: 'text', minDate: '2026-01-01' },
    ];
    expect(zSchemaUpdate.parse({ fields }).fields).toEqual([
      { name: 'author', kind: 'reference' },
      { name: 'title', kind: 'text' },
    ]);
  });
  it('refuses impossible limits of lists and dates, in the push and the App API', () => {
    const fields = [
      { name: 'gallery', kind: 'assets', minValues: 3, maxValues: 1 },
      { name: 'day', kind: 'date', minDate: '2026-02-30' },
    ];
    const messages = [
      'Field minValues (3) is greater than maxValues (1): no value can satisfy both',
      'Field minDate (2026-02-30) is not a date (YYYY-MM-DD)',
    ];
    const issuesOf = (result: { error?: { issues: { message: string }[] } }) => result.error?.issues.map(it => it.message);

    expect(issuesOf(zSchemaPush.safeParse({ schemas: [{ id: 'Page', type: 'root', fields }] }))).toEqual(messages);
    expect(issuesOf(zSchemaUpdate.safeParse({ fields }))).toEqual(messages);
  });
  it('drops a defaultValue, which Localess no longer has, from the push and the imports', () => {
    const schemas = [{ id: 'Page', type: 'root', fields: [{ name: 'title', kind: 'text', defaultValue: 'Untitled' }] }];
    const fieldOf = (parsed: { fields?: object[] }[]) => parsed[0].fields?.[0];

    expect(fieldOf(zSchemaPush.parse({ schemas }).schemas as { fields?: object[] }[])).toEqual({ name: 'title', kind: 'text' });
    expect(fieldOf(zSchemaExportArraySchema.parse(schemas) as { fields?: object[] }[])).toEqual({ name: 'title', kind: 'text' });
  });
  it('leaves imports free to carry existing ranges no value satisfies', () => {
    expect(
      zSchemaExportArraySchema.safeParse([
        { id: 'Page', type: 'root', fields: [{ name: 'tags', kind: 'options', source: 'Tag', minValues: 3, maxValues: 1 }] },
      ]).success,
    ).toBe(true);
  });
  it('leaves imports free to carry existing SCHEMA fields without schemas', () => {
    expect(zSchemaExportArraySchema.safeParse([{ id: 'Page', type: 'root', fields: [{ name: 'hero', kind: 'schema' }] }]).success).toBe(
      true,
    );
  });
});

describe('App API schema requests', () => {
  it('refuse an unknown field (strict bodies), keeping the nested field shapes as before', () => {
    expect(zSchemaCreate.safeParse({ name: 'card', type: 'node', label: ['a'] }).success).toBe(false);
    expect(zSchemaUpdate.safeParse({ previewFeild: 'title' }).success).toBe(false);
    expect(zSchemaRename.safeParse({ name: 'card', id: 'x' }).success).toBe(false);
    expect(zSchemaCreate.safeParse({ name: 'card', type: 'node', displayName: 'Card' }).success).toBe(true);
    expect(zSchemaUpdate.safeParse({ fields: [{ name: 'title', kind: 'text', displayName: 'Title' }], labels: ['ui'] }).success).toBe(true);
  });
  it('refuse a range no value can satisfy', () => {
    expect(zSchemaUpdate.safeParse({ fields: [{ name: 'price', kind: 'number', minValue: 10, maxValue: 1 }] }).success).toBe(false);
    expect(zSchemaUpdate.safeParse({ fields: [{ name: 'title', kind: 'text', maxLength: -1 }] }).success).toBe(false);
    expect(zSchemaUpdate.safeParse({ fields: [{ name: 'price', kind: 'number', minValue: 1, maxValue: 10 }] }).success).toBe(true);
  });
});

describe('schema display name, description and labels: one rule for the App API and the push', () => {
  const ok = { displayName: 'x'.repeat(50), description: 'x'.repeat(250), labels: ['ui', 'x'.repeat(50)] };
  const pushed = (schema: object) => zSchemaPush.safeParse({ schemas: [{ id: 'Page', type: 'root', ...schema }] });

  it('accepts a display name up to 50, a description up to 250 and labels of 2-50 characters without spaces', () => {
    expect(zSchemaUpdate.safeParse(ok).success).toBe(true);
    expect(zSchemaCreate.safeParse({ name: 'card', type: 'node', displayName: ok.displayName }).success).toBe(true);
    expect(pushed(ok).success).toBe(true);
  });
  it('refuses a longer display name or description, wherever it comes from', () => {
    for (const bad of [{ displayName: 'x'.repeat(51) }, { description: 'x'.repeat(251) }]) {
      expect(zSchemaUpdate.safeParse(bad).success).toBe(false);
      expect(pushed(bad).success).toBe(false);
    }
    expect(zSchemaCreate.safeParse({ name: 'card', type: 'node', displayName: 'x'.repeat(51) }).success).toBe(false);
  });
  it("refuses spaces around a display name, a schema's or a field's, saying where", () => {
    for (const displayName of [' Page', 'Page ', '\tPage', 'Page\u00a0', ' ']) {
      expect(zSchemaCreate.safeParse({ name: 'card', type: 'node', displayName }).success).toBe(false);
      expect(zSchemaUpdate.safeParse({ displayName }).success).toBe(false);
      expect(zSchemaUpdate.safeParse({ fields: [{ name: 'title', kind: 'text', displayName }] }).success).toBe(false);
      expect(
        pushed({ displayName, fields: [{ name: 'title', kind: 'text', displayName }] }).error?.issues.map(it => [it.path, it.message]),
      ).toEqual([
        [['schemas', 0, 'displayName'], 'Display names have no spaces around'],
        [['schemas', 0, 'fields', 0, 'displayName'], 'Display names have no spaces around'],
      ]);
    }
    expect(pushed({ displayName: 'Blog  Post', fields: [{ name: 'title', kind: 'text', displayName: '' }] }).success).toBe(true);
  });
  it('refuses a label too short, too long or with spaces', () => {
    for (const label of ['x', 'x'.repeat(51), 'two words']) {
      expect(zSchemaUpdate.safeParse({ labels: [label] }).success).toBe(false);
      expect(pushed({ labels: [label] }).success).toBe(false);
    }
  });
  it('says which label has spaces, at the label', () => {
    expect(pushed({ labels: ['ui', 'two words'] }).error?.issues.map(it => [it.path, it.message])).toEqual([
      [['schemas', 0, 'labels', 1], "Label 'two words' has spaces"],
    ]);
  });
  it('leaves imports free to carry existing labels with spaces', () => {
    expect(zSchemaExportArraySchema.safeParse([{ id: 'Page', type: 'root', labels: ['two words'] }]).success).toBe(true);
  });
});

describe('a deprecated field is never required: one rule for the App API and the push', () => {
  const field = (settings: object) => ({ name: 'teaser', kind: 'text', ...settings });
  const pushed = (settings: object) => zSchemaPush.safeParse({ schemas: [{ id: 'Page', type: 'root', fields: [field(settings)] }] });
  const updated = (settings: object) => zSchemaUpdate.safeParse({ fields: [field(settings)] });

  it('refuses both together, at required', () => {
    const both = { deprecated: true, required: true };
    const message = "A deprecated field can't be required: remove required";
    expect(pushed(both).error?.issues.map(it => [it.path, it.message])).toEqual([[['schemas', 0, 'fields', 0, 'required'], message]]);
    expect(updated(both).error?.issues.map(it => [it.path, it.message])).toEqual([[['fields', 0, 'required'], message]]);
  });

  it('takes each alone, or the other one off', () => {
    for (const settings of [
      { deprecated: true },
      { required: true },
      { deprecated: true, required: false },
      { deprecated: false, required: true },
    ]) {
      expect(pushed(settings).success).toBe(true);
      expect(updated(settings).success).toBe(true);
    }
  });
});

describe('enum values: one rule for the App API and the push', () => {
  const pushed = (values: object[]) => zSchemaPush.safeParse({ schemas: [{ id: 'Size', type: 'enum', values }] });
  const issues = (result: { error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
    result.error?.issues.map(it => [it.path, it.message]);

  it('accepts a name of 1-50 characters and a value of 1-50, a single letter included', () => {
    const values = [
      { name: 'S', value: 's' },
      { name: 'x'.repeat(50), value: 'extra-large_2' },
    ];
    expect(pushed(values).success).toBe(true);
    expect(zSchemaUpdate.safeParse({ values }).success).toBe(true);
  });
  it('refuses an empty or long name, or one with spaces around', () => {
    for (const name of ['', 'x'.repeat(51), ' Small']) {
      expect(pushed([{ name, value: 's' }]).success).toBe(false);
      expect(zSchemaUpdate.safeParse({ values: [{ name, value: 's' }] }).success).toBe(false);
    }
  });
  it('refuses a value that is empty, long, or not a letter first and a letter or digit last', () => {
    for (const value of ['', 'x'.repeat(51), '1st', 'two words', 'last-', '_x']) {
      expect(pushed([{ name: 'A', value }]).success).toBe(false);
      expect(zSchemaUpdate.safeParse({ values: [{ name: 'A', value }] }).success).toBe(false);
    }
  });
  it('refuses a value used twice, at the later one', () => {
    const values = [
      { name: 'Large', value: 'large' },
      { name: 'Big', value: 'large' },
    ];
    expect(issues(pushed(values))).toEqual([[['schemas', 0, 'values', 1, 'value'], "Enum value 'large' is used twice"]]);
    expect(issues(zSchemaUpdate.safeParse({ values }))).toEqual([[['values', 1, 'value'], "Enum value 'large' is used twice"]]);
  });
  it('leaves imports free to carry existing values', () => {
    expect(
      zSchemaExportArraySchema.safeParse([
        {
          id: 'Size',
          type: 'enum',
          values: [
            { name: ' Small ', value: 'two words' },
            { name: 'Big', value: 'two words' },
          ],
        },
      ]).success,
    ).toBe(true);
  });
});

describe('zSchemaName: one rule for the App API, the push and the import', () => {
  const ACCEPTED = ['card', 'Card', 'hero-banner', 'hero_banner', 'blog.post', 'h1', 'x'.repeat(50)];
  const REFUSED = [
    'Localess',
    'localess-content',
    'LocalessHero',
    'a',
    '1',
    '1card',
    'a-',
    'a_',
    '-a',
    'my card',
    'card!',
    'x'.repeat(51),
    '',
  ];

  it('accepts and refuses the same names wherever a name comes from', () => {
    const ways = {
      name: (name: string) => zSchemaName.safeParse(name).success,
      create: (name: string) => zSchemaCreate.safeParse({ name, type: 'node' }).success,
      rename: (name: string) => zSchemaRename.safeParse({ name }).success,
      push: (name: string) => zSchemaPush.safeParse({ schemas: [{ id: name, type: 'node' }] }).success,
      export: (name: string) => zSchemaExportArraySchema.safeParse([{ id: name, type: 'node' }]).success,
    };
    for (const [way, accepts] of Object.entries(ways)) {
      for (const name of ACCEPTED) expect(accepts(name), `${way} accepts ${name}`).toBe(true);
      for (const name of REFUSED) expect(accepts(name), `${way} refuses ${name}`).toBe(false);
    }
  });

  it('says why', () => {
    expect(zSchemaName.safeParse('LocalessHero').error?.issues[0].message).toBe('Schema names starting with Localess are reserved');
    expect(zSchemaName.safeParse('1card').error?.issues[0].message).toMatch(/^Schema names start with a letter/);
  });
});

describe('schemaFieldSchema', () => {
  // Compiled, not run. What a kind lacks here is dropped from a push and from the editor's Save without a word.
  it('has the settings of the model for each kind, no more and no fewer', () => {
    type Keys<T extends { kind: SchemaFieldKind }> = { [K in SchemaFieldKind]: keyof Extract<T, { kind: K }> };
    expectTypeOf<Keys<z.infer<typeof schemaFieldSchema>>>().toEqualTypeOf<Keys<SchemaField>>();
  });
});
