import { AssetFileType, Schema, SchemaExport, SchemaField, SchemaFieldKind, SchemaType } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { checkSchemaFields, docSchemaToExport, isSchemaChanged, planSchemaPush } from './schema.utils.js';

// What a stored row adds to a model; the functions under test key rows by the map key, not by `id`.
const stored = { id: 'stored', name: 'stored', createdAt: {} as never, updatedAt: {} as never };

describe('isSchemaChanged', () => {
  it('takes a switch that is off as one left out, on either side', () => {
    const title = { name: 'title', kind: SchemaFieldKind.TEXT } as const;
    const changed = (stored: object, pushed: object) =>
      isSchemaChanged({ type: SchemaType.NODE, fields: [{ ...title, ...stored }] } as never, {
        id: 'X',
        type: SchemaType.NODE,
        fields: [{ ...title, ...pushed }],
      });
    expect(changed({ required: false, translatable: false }, {})).toBe(false);
    expect(changed({}, { required: false, deprecated: false })).toBe(false);
    expect(changed({ required: false }, { required: true })).toBe(true);
    expect(changed({ translatable: true }, {})).toBe(true);
  });

  it('returns false for an identical component', () => {
    const existing: Schema = {
      type: SchemaType.NODE,
      displayName: 'Button',
      fields: [{ name: 'label', kind: SchemaFieldKind.TEXT, required: true }],
      ...stored,
    };
    expect(
      isSchemaChanged(existing, {
        id: 'Button',
        type: SchemaType.NODE,
        displayName: 'Button',
        fields: [{ name: 'label', kind: SchemaFieldKind.TEXT, required: true }],
      }),
    ).toBe(false);
  });

  it('returns true when a field changes', () => {
    const existing: Schema = { type: SchemaType.NODE, fields: [], ...stored };
    expect(isSchemaChanged(existing, { id: 'Button', type: SchemaType.NODE, fields: [{ name: 'x', kind: SchemaFieldKind.TEXT }] })).toBe(
      true,
    );
  });

  it('ignores object key order in fields', () => {
    const existing: Schema = {
      type: SchemaType.NODE,
      fields: [{ name: 'label', kind: SchemaFieldKind.TEXT, required: true }],
      ...stored,
    };
    // same field, keys in a different order
    const imported = { id: 'Button', type: SchemaType.NODE, fields: [{ kind: SchemaFieldKind.TEXT, required: true, name: 'label' }] };
    expect(isSchemaChanged(existing, imported as never)).toBe(false);
  });

  it('returns true when the schema type itself changes', () => {
    const existing: Schema = { type: SchemaType.NODE, fields: [], ...stored };
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.ROOT, fields: [] })).toBe(true);
    const existingEnum: Schema = { type: SchemaType.ENUM, values: [], ...stored };
    expect(isSchemaChanged(existingEnum, { id: 'X', type: SchemaType.NODE, fields: [] })).toBe(true);
  });

  it('returns true when displayName changes, including undefined vs set', () => {
    const existing: Schema = { type: SchemaType.NODE, displayName: 'Button', fields: [], ...stored };
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, displayName: 'Buttons', fields: [] })).toBe(true);
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, fields: [] })).toBe(true);
    const existingBare: Schema = { type: SchemaType.NODE, fields: [], ...stored };
    expect(isSchemaChanged(existingBare, { id: 'X', type: SchemaType.NODE, displayName: 'Button', fields: [] })).toBe(true);
  });

  it('returns true when the schema or an enum value is deprecated, or says otherwise what to use', () => {
    const changed = (row: object, pushed: object) =>
      isSchemaChanged({ type: SchemaType.NODE, ...stored, ...row }, { id: 'X', type: SchemaType.NODE, ...pushed });
    expect(changed({}, { deprecated: true })).toBe(true);
    expect(changed({ deprecated: true }, {})).toBe(true);
    expect(changed({ deprecated: true, deprecatedDescription: 'A' }, { deprecated: true, deprecatedDescription: 'B' })).toBe(true);
    // The same as leaving it out.
    expect(changed({}, { deprecated: false })).toBe(false);
    const value = { name: 'Red', value: 'red' };
    const colors = { type: SchemaType.ENUM, values: [value] };
    expect(changed(colors, { ...colors, values: [{ ...value, deprecated: true }] })).toBe(true);
  });

  it('returns true when description changes', () => {
    const existing: Schema = { type: SchemaType.NODE, description: 'Old', fields: [], ...stored };
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, description: 'New', fields: [] })).toBe(true);
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, fields: [] })).toBe(true);
  });

  it('returns true when labels change (order-insensitive via isLabelsEqual)', () => {
    const existing: Schema = { type: SchemaType.NODE, labels: ['a', 'b'], fields: [], ...stored };
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, labels: ['b', 'a'], fields: [] })).toBe(false);
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, labels: ['a', 'c'], fields: [] })).toBe(true);
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.NODE, fields: [] })).toBe(true);
  });

  it('takes what says nothing as left out, on both sides: an empty text or list, a switch that is off, files of any type', () => {
    const file = { name: 'file', kind: SchemaFieldKind.ASSET } as const;
    const plain = { type: SchemaType.ROOT, fields: [file] };
    const idle = {
      ...plain,
      displayName: '',
      description: '',
      previewField: '',
      labels: [],
      deprecated: false,
      deprecatedDescription: 'Old',
      fields: [{ ...file, fileType: AssetFileType.ANY, required: false, displayName: '', deprecated: false, deprecatedDescription: 'Old' }],
    };
    const color = { name: 'Red', value: 'red' };
    const colors = { type: SchemaType.ENUM, values: [color] };
    const idleColors = { ...colors, values: [{ ...color, deprecated: false, deprecatedDescription: 'Use blue' }] };
    for (const [one, other] of [
      [plain, idle],
      [colors, idleColors],
    ]) {
      expect(isSchemaChanged({ ...one, ...stored }, { id: 'X', ...other })).toBe(false);
      expect(isSchemaChanged({ ...other, ...stored }, { id: 'X', ...one })).toBe(false);
      expect(docSchemaToExport('X', { ...other, ...stored })).toEqual({ id: 'X', ...one });
      expect(planSchemaPush(new Map(), [{ id: 'X', ...other }]).creates).toEqual([{ id: 'X', ...one }]);
    }
  });

  it('exports no deprecation message of a schema that is not deprecated', () => {
    const old = { type: SchemaType.ENUM, deprecated: false, deprecatedDescription: 'Use b', ...stored } as Schema;
    expect(docSchemaToExport('X', old)).toEqual({ id: 'X', type: SchemaType.ENUM });
    expect(docSchemaToExport('X', { ...old, deprecated: true })).toEqual({
      id: 'X',
      type: SchemaType.ENUM,
      deprecated: true,
      deprecatedDescription: 'Use b',
    });
  });

  it('returns true when previewField changes on ROOT/NODE schemas', () => {
    const existing: Schema = { type: SchemaType.ROOT, previewField: 'title', fields: [], ...stored };
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.ROOT, previewField: 'title', fields: [] })).toBe(false);
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.ROOT, previewField: 'subtitle', fields: [] })).toBe(true);
    expect(isSchemaChanged(existing, { id: 'X', type: SchemaType.ROOT, fields: [] })).toBe(true);
  });

  it('returns false for identical ROOT schemas (not just NODE)', () => {
    const existing: Schema = {
      type: SchemaType.ROOT,
      fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, required: true }],
      ...stored,
    };
    expect(
      isSchemaChanged(existing, {
        id: 'Page',
        type: SchemaType.ROOT,
        fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, required: true }],
      }),
    ).toBe(false);
  });

  it('returns true when ENUM values change, false when identical modulo key order', () => {
    const existing: Schema = { type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }], ...stored };
    expect(isSchemaChanged(existing, { id: 'Kind', type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }] })).toBe(false);
    expect(isSchemaChanged(existing, { id: 'Kind', type: SchemaType.ENUM, values: [{ value: 'a', name: 'A' }] })).toBe(false);
    expect(isSchemaChanged(existing, { id: 'Kind', type: SchemaType.ENUM, values: [{ name: 'A', value: 'b' }] })).toBe(true);
    expect(isSchemaChanged(existing, { id: 'Kind', type: SchemaType.ENUM })).toBe(true);
  });

  it('returns false when both sides omit fields on a ROOT/NODE schema', () => {
    const existing: Schema = { type: SchemaType.NODE, ...stored };
    expect(isSchemaChanged(existing, { id: 'Button', type: SchemaType.NODE })).toBe(false);
  });

  it('returns false when both sides omit values on an ENUM schema', () => {
    const existing: Schema = { type: SchemaType.ENUM, ...stored };
    expect(isSchemaChanged(existing, { id: 'Kind', type: SchemaType.ENUM })).toBe(false);
  });
});

describe('docSchemaToExport', () => {
  it('maps a component and drops timestamps/absent optionals', () => {
    const schema: Schema = {
      type: SchemaType.ROOT,
      displayName: 'Page',
      previewField: 'title',
      fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, required: true }],
      ...stored,
    };
    expect(docSchemaToExport('Page', schema)).toEqual({
      id: 'Page',
      type: SchemaType.ROOT,
      displayName: 'Page',
      previewField: 'title',
      fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, required: true }],
    });
  });

  it('maps an enum', () => {
    const schema: Schema = { type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }], ...stored };
    expect(docSchemaToExport('Kind', schema)).toEqual({ id: 'Kind', type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }] });
  });

  it('maps a component including description and labels', () => {
    const schema: Schema = {
      type: SchemaType.NODE,
      description: 'A reusable button',
      labels: ['ui', 'button'],
      ...stored,
    };
    expect(docSchemaToExport('Button', schema)).toEqual({
      id: 'Button',
      type: SchemaType.NODE,
      description: 'A reusable button',
      labels: ['ui', 'button'],
    });
  });

  it('maps an enum including displayName, description and labels', () => {
    const schema: Schema = {
      type: SchemaType.ENUM,
      displayName: 'Button Type',
      description: 'Visual style options',
      labels: ['ui'],
      ...stored,
    };
    expect(docSchemaToExport('ButtonType', schema)).toEqual({
      id: 'ButtonType',
      type: SchemaType.ENUM,
      displayName: 'Button Type',
      description: 'Visual style options',
      labels: ['ui'],
    });
  });

  it('omits every absent optional on a bare component', () => {
    const schema: Schema = { type: SchemaType.NODE, ...stored };
    expect(docSchemaToExport('Bare', schema)).toEqual({ id: 'Bare', type: SchemaType.NODE });
  });

  it('omits every absent optional on a bare enum', () => {
    const schema: Schema = { type: SchemaType.ENUM, ...stored };
    expect(docSchemaToExport('BareEnum', schema)).toEqual({ id: 'BareEnum', type: SchemaType.ENUM });
  });
});

function componentDoc(fields: SchemaField[] = []): Schema {
  return { type: SchemaType.NODE, fields, ...stored };
}

describe('planSchemaPush', () => {
  it('classifies create / update / unchanged', () => {
    const existing = new Map<string, Schema>([
      ['Same', componentDoc([{ name: 'label', kind: SchemaFieldKind.TEXT }])],
      ['Changed', componentDoc([])],
    ]);
    const incoming: SchemaExport[] = [
      { id: 'Same', type: SchemaType.NODE, fields: [{ name: 'label', kind: SchemaFieldKind.TEXT }] },
      { id: 'Changed', type: SchemaType.NODE, fields: [{ name: 'extra', kind: SchemaFieldKind.TEXT }] },
      { id: 'Fresh', type: SchemaType.NODE },
    ];
    const plan = planSchemaPush(existing, incoming);
    expect(plan.creates.map(s => s.id)).toEqual(['Fresh']);
    expect(plan.updates.map(s => s.id)).toEqual(['Changed']);
    expect(plan.unchanged).toEqual(['Same']);
    expect(plan.errors).toEqual([]);
  });

  it('refuses a new name taking the type name of another schema, kept or pushed', () => {
    const existing = new Map<string, Schema>([
      ['HeroBanner', componentDoc()],
      ['HTMLBlock', componentDoc()],
    ]);
    const plan = planSchemaPush(existing, [
      { id: 'HeroBanner', type: SchemaType.NODE },
      { id: 'htmlBlock', type: SchemaType.NODE },
      { id: 'hero-banner', type: SchemaType.NODE },
      { id: 'blog.post', type: SchemaType.NODE },
      { id: 'BlogPost', type: SchemaType.NODE },
    ]);
    expect(plan.errors).toEqual([
      "Schema 'htmlBlock' takes the type name HtmlBlock, which differs only in case from HTMLBlock of the schema 'HTMLBlock': use another name",
      "Schema 'hero-banner' takes the type name HeroBanner, as the schema 'HeroBanner' does: use another name",
      "Schema 'blog.post' takes the type name BlogPost, as the schema 'BlogPost' does: use another name",
      "Schema 'BlogPost' takes the type name BlogPost, as the schema 'blog.post' does: use another name",
    ]);
  });

  it('keeps the schemas the push leaves out', () => {
    const existing = new Map<string, Schema>([['Stale', componentDoc()]]);
    const plan = planSchemaPush(existing, [{ id: 'Fresh', type: SchemaType.NODE }]);
    expect(plan).toEqual({ creates: [{ id: 'Fresh', type: SchemaType.NODE }], updates: [], unchanged: [], errors: [] });
  });

  it('classifies ENUM creates, updates and unchanged, same as components', () => {
    const existing = new Map<string, Schema>([
      ['SameEnum', { type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }], ...stored }],
      ['ChangedEnum', { type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }], ...stored }],
    ]);
    const incoming: SchemaExport[] = [
      { id: 'SameEnum', type: SchemaType.ENUM, values: [{ name: 'A', value: 'a' }] },
      { id: 'ChangedEnum', type: SchemaType.ENUM, values: [{ name: 'A', value: 'b' }] },
      { id: 'FreshEnum', type: SchemaType.ENUM, values: [{ name: 'X', value: 'x' }] },
    ];
    const plan = planSchemaPush(existing, incoming);
    expect(plan.creates.map(s => s.id)).toEqual(['FreshEnum']);
    expect(plan.updates.map(s => s.id)).toEqual(['ChangedEnum']);
    expect(plan.unchanged).toEqual(['SameEnum']);
  });

  it('does not crash on an unrestricted SCHEMA/SCHEMAS field (schemas omitted or empty)', () => {
    const existing = new Map<string, Schema>([['Stale', componentDoc()]]);
    const incoming: SchemaExport[] = [
      {
        id: 'Page',
        type: SchemaType.ROOT,
        fields: [
          { name: 'blocks', kind: SchemaFieldKind.SCHEMAS },
          { name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: [] },
        ],
      },
    ];
    const plan = planSchemaPush(existing, incoming);
    expect(plan.errors).toEqual([]);
  });
});

describe('planSchemaPush: a schema keeps its type', () => {
  const types = [SchemaType.ROOT, SchemaType.NODE, SchemaType.ENUM];
  const pairs = types.flatMap(from => types.filter(to => to !== from).map(to => [from, to] as const));

  it.each(pairs)('refuses %s -> %s and writes nothing for it', (from, to) => {
    const existing = new Map<string, Schema>([['card', { type: from, ...stored }]]);
    const plan = planSchemaPush(existing, [{ id: 'card', type: to }]);
    expect(plan.errors).toEqual([
      `Schema 'card': its type is ${from} and can't change to ${to}. Use a new name, or delete the schema in the app first.`,
    ]);
    expect(plan.updates).toEqual([]);
    expect(plan.creates).toEqual([]);
    expect(plan.unchanged).toEqual([]);
  });

  it('checks fields elsewhere in the push against the type the schema keeps', () => {
    const existing = new Map<string, Schema>([['card', componentDoc()]]);
    const plan = planSchemaPush(existing, [
      { id: 'card', type: SchemaType.ENUM },
      { id: 'page', type: SchemaType.ROOT, fields: [{ name: 'items', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] }] },
    ]);
    expect(plan.errors).toHaveLength(1);
    expect(plan.errors[0]).toContain("can't change to enum");
    expect(plan.creates.map(s => s.id)).toEqual(['page']);
  });

  it('still updates a schema whose type stays and whose fields change', () => {
    const existing = new Map<string, Schema>([['page', { type: SchemaType.ROOT, fields: [], ...stored }]]);
    const plan = planSchemaPush(existing, [{ id: 'page', type: SchemaType.ROOT, fields: [{ name: 'title', kind: SchemaFieldKind.TEXT }] }]);
    expect(plan.errors).toEqual([]);
    expect(plan.updates.map(s => s.id)).toEqual(['page']);
  });
});

describe('checkSchemaFields', () => {
  const types = new Map([
    ['page', SchemaType.ROOT],
    ['card', SchemaType.NODE],
    ['colors', SchemaType.ENUM],
  ]);
  const text = (name: string): SchemaField => ({ name, kind: SchemaFieldKind.TEXT });

  it('accepts a schema whose fields are unique, whose preview is one of them, and whose references are a NODE / an ENUM', () => {
    const fields: SchemaField[] = [
      text('title'),
      { name: 'items', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] },
      { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors' },
    ];
    expect(checkSchemaFields({ previewField: 'title', fields }, types)).toEqual([]);
    expect(checkSchemaFields({}, types)).toEqual([]);
  });

  it('refuses a field name defined more than once (case-sensitive), once per name', () => {
    expect(checkSchemaFields({ fields: [text('title'), text('Title'), text('title'), text('title')] }, types)).toEqual([
      "field 'title' is defined more than once",
    ]);
  });

  it('refuses a preview field that is not a field of the schema, or of a kind that can not be a preview', () => {
    expect(checkSchemaFields({ previewField: 'nope', fields: [text('title')] }, types)).toEqual([
      "preview field 'nope' is not a field of the schema",
    ]);
    expect(checkSchemaFields({ previewField: 'body', fields: [{ name: 'body', kind: SchemaFieldKind.RICH_TEXT }] }, types)).toEqual([
      "preview field 'body' is a richtext field, which can not be a preview",
    ]);
  });

  it('refuses blocks that are not an existing NODE, and options from what is not an existing ENUM', () => {
    const fields: SchemaField[] = [
      { name: 'items', kind: SchemaFieldKind.SCHEMAS, schemas: ['card', 'page', 'gone'] },
      { name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['colors'] },
      { name: 'color', kind: SchemaFieldKind.OPTION, source: 'card' },
      { name: 'tags', kind: SchemaFieldKind.OPTIONS, source: 'gone' },
    ];
    expect(checkSchemaFields({ fields }, types)).toEqual([
      "field 'items' allows 'page', which is not a node schema",
      "field 'items' allows 'gone', which does not exist",
      "field 'hero' allows 'colors', which is not a node schema",
      "field 'color' takes its options from 'card', which is not an enum schema",
      "field 'tags' takes its options from 'gone', which does not exist",
    ]);
  });
});

describe('planSchemaPush: fields checked against the schemas after the push', () => {
  const existing = new Map<string, Schema>([['colors', { type: SchemaType.ENUM, ...stored }]]);

  it('accepts references to schemas the same push creates', () => {
    const plan = planSchemaPush(existing, [
      { id: 'page', type: SchemaType.ROOT, fields: [{ name: 'items', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] }] },
      { id: 'card', type: SchemaType.NODE, fields: [{ name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors' }] },
    ]);
    expect(plan.errors).toEqual([]);
  });

  it('names the schema of every field error', () => {
    const plan = planSchemaPush(existing, [
      {
        id: 'page',
        type: SchemaType.ROOT,
        previewField: 'nope',
        fields: [{ name: 'items', kind: SchemaFieldKind.SCHEMAS, schemas: ['colors'] }],
      },
    ]);
    expect(plan.errors).toEqual([
      "Schema 'page': preview field 'nope' is not a field of the schema",
      "Schema 'page': field 'items' allows 'colors', which is not a node schema",
    ]);
  });
});
