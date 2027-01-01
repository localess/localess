import {
  CONTENT_DEFAULT_LOCALE,
  ContentAsset,
  ContentData,
  ContentReference,
  extractContent,
  Schema,
  SchemaComponent,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { collectTranslatableFields, dropIdleTranslations, extractSchemaContent, hasStoredValue, richTextLength } from './content.utils';

function field(partial: Partial<SchemaField> & Pick<SchemaField, 'name' | 'kind'>): SchemaField {
  return partial as SchemaField;
}

function rootSchema(fields: SchemaField[], id = 'root-1'): SchemaComponent {
  return { id, name: id, type: SchemaType.ROOT, fields } as SchemaComponent;
}

describe('content utils', () => {
  describe('hasStoredValue', () => {
    const stores = (kind: SchemaFieldKind, values: Record<string, unknown>) =>
      hasStoredValue({ _id: '1', _schema: 'root-1', ...values } as ContentData, field({ name: 'old', kind }));

    it('takes an emptied field as none', () => {
      expect(stores(SchemaFieldKind.TEXT, {})).toBe(false);
      expect(stores(SchemaFieldKind.TEXT, { old: '' })).toBe(false);
      expect(stores(SchemaFieldKind.REFERENCES, { old: [] })).toBe(false);
      expect(stores(SchemaFieldKind.LINK, { old: { kind: 'LINK', type: 'url', target: '_self' } })).toBe(false);
      expect(stores(SchemaFieldKind.RICH_TEXT, { old: { type: 'doc', content: [{ type: 'paragraph' }] } })).toBe(false);
    });

    it('finds a value in any locale, a switch that is off, a zero and a block no schema serves', () => {
      expect(stores(SchemaFieldKind.TEXT, { old: '', old_i18n_fr: 'Bonjour' })).toBe(true);
      expect(stores(SchemaFieldKind.BOOLEAN, { old: false })).toBe(true);
      expect(stores(SchemaFieldKind.NUMBER, { old: 0 })).toBe(true);
      expect(stores(SchemaFieldKind.SCHEMAS, { old: [{ _id: '2', _schema: 'gone' }] })).toBe(true);
    });

    it('leaves a field whose name only starts the same alone', () => {
      expect(stores(SchemaFieldKind.TEXT, { older: 'x' })).toBe(false);
    });
  });

  describe('dropIdleTranslations', () => {
    const text = (name: string, translatable: boolean) => field({ name, kind: SchemaFieldKind.TEXT, translatable });
    const blocks = field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] });
    const one = field({ name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['card'] });
    const card = { ...rootSchema([text('heading', false)], 'card'), type: SchemaType.NODE } as Schema;
    const schemas = new Map<string, Schema>([
      ['root-1', rootSchema([text('title', false), text('titleLong', true), blocks, one])],
      ['card', card],
    ]);
    const dropped = (data: Record<string, unknown>) => {
      const content = { _id: '1', _schema: 'root-1', ...data } as ContentData;
      dropIdleTranslations(content, schemas);
      return content;
    };

    it('deletes every translation of a field that is not translatable, and nothing else', () => {
      expect(dropped({ title: 'A', title_i18n_de: 'B', title_i18n_fr: 'C', titleLong: 'D', titleLong_i18n_de: 'E' })).toEqual({
        _id: '1',
        _schema: 'root-1',
        title: 'A',
        titleLong: 'D',
        titleLong_i18n_de: 'E',
      });
    });

    it('goes into the blocks, in a list or alone, and leaves what no schema or field describes', () => {
      const block = { _id: 'c', _schema: 'card', heading: 'A', heading_i18n_de: 'B' };
      const gone = { _id: 'g', _schema: 'gone', heading_i18n_de: 'B' };
      const clean = { _id: 'c', _schema: 'card', heading: 'A' };
      expect(dropped({ body: [{ ...block }, gone], hero: { ...block }, old_i18n_de: 'F' })).toEqual({
        _id: '1',
        _schema: 'root-1',
        body: [clean, gone],
        hero: clean,
        old_i18n_de: 'F',
      });
    });
  });

  describe('extractSchemaContent', () => {
    it('reads the default-locale value for non-translatable fields regardless of locale', () => {
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: false })]);
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello' };
      expect(extractSchemaContent(data, schema, 'fr', false)).toEqual({ title: 'Hello' });
    });

    it('reads the locale-suffixed value for translatable fields on a non-default locale', () => {
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })]);
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello', title_i18n_fr: 'Bonjour' };
      expect(extractSchemaContent(data, schema, 'fr', false)).toEqual({ title: 'Bonjour' });
    });

    it('reads the base value for translatable fields on the default locale', () => {
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })]);
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello', title_i18n_fr: 'Bonjour' };
      expect(extractSchemaContent(data, schema, CONTENT_DEFAULT_LOCALE.id, false)).toEqual({ title: 'Hello' });
    });

    it('omits SCHEMA/SCHEMAS fields unless full=true', () => {
      const schema = rootSchema([
        field({ name: 'title', kind: SchemaFieldKind.TEXT }),
        field({ name: 'child', kind: SchemaFieldKind.SCHEMA }),
      ]);
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello', child: { _id: '2', _schema: 'x' } };
      expect(extractSchemaContent(data, schema, 'default', false)).toEqual({ title: 'Hello' });
      expect(extractSchemaContent(data, schema, 'default', true)).toEqual({ title: 'Hello', child: { _id: '2', _schema: 'x' } });
    });

    it('only includes array-kind fields (OPTIONS/REFERENCES/ASSETS/SCHEMAS) when the value is actually an array', () => {
      const schema = rootSchema([field({ name: 'tags', kind: SchemaFieldKind.OPTIONS })]);
      const arrayData: ContentData = { _id: '1', _schema: 'root-1', tags: ['a', 'b'] };
      const scalarData: ContentData = { _id: '1', _schema: 'root-1', tags: 'not-an-array' };
      expect(extractSchemaContent(arrayData, schema, 'default', true)).toEqual({ tags: ['a', 'b'] });
      expect(extractSchemaContent(scalarData, schema, 'default', true)).toEqual({});
    });

    it('skips fields whose value is undefined', () => {
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT })]);
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      expect(extractSchemaContent(data, schema, 'default', true)).toEqual({});
    });
  });

  describe('extractContent', () => {
    it('always carries _id and _schema', () => {
      const schemas = new Map([['root-1', rootSchema([])]]);
      const content: ContentData = { _id: '1', _schema: 'root-1' };
      expect(extractContent(content, schemas, 'default')).toEqual({ _id: '1', _schema: 'root-1' });
    });

    it('falls back to the base value when the locale-suffixed value is missing for a translatable field', () => {
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })]);
      const schemas = new Map([['root-1', schema]]);
      const content: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello' };
      expect(extractContent(content, schemas, 'fr')).toEqual({ _id: '1', _schema: 'root-1', title: 'Hello' });
    });

    it('prefers the locale-suffixed value for a translatable field when present', () => {
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })]);
      const schemas = new Map([['root-1', schema]]);
      const content: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello', title_i18n_fr: 'Bonjour' };
      expect(extractContent(content, schemas, 'fr')).toEqual({
        _id: '1',
        _schema: 'root-1',
        title: 'Bonjour',
      });
    });

    it('recurses into a nested SCHEMA field', () => {
      const childSchema = {
        ...rootSchema([field({ name: 'label', kind: SchemaFieldKind.TEXT })], 'child-1'),
        type: SchemaType.NODE,
      } as SchemaComponent;
      const parentSchema = rootSchema([field({ name: 'child', kind: SchemaFieldKind.SCHEMA, schemas: ['child-1'] })]);
      const schemas = new Map([
        ['root-1', parentSchema],
        ['child-1', childSchema],
      ]);
      const content: ContentData = {
        _id: '1',
        _schema: 'root-1',
        child: { _id: '2', _schema: 'child-1', label: 'Nested' },
      };
      expect(extractContent(content, schemas, 'default')['child']).toEqual({
        _id: '2',
        _schema: 'child-1',
        label: 'Nested',
      });
    });

    it('recurses into a nested SCHEMAS array field', () => {
      const childSchema = {
        ...rootSchema([field({ name: 'label', kind: SchemaFieldKind.TEXT })], 'child-1'),
        type: SchemaType.NODE,
      } as SchemaComponent;
      const parentSchema = rootSchema([field({ name: 'children', kind: SchemaFieldKind.SCHEMAS, schemas: ['child-1'] })]);
      const schemas = new Map([
        ['root-1', parentSchema],
        ['child-1', childSchema],
      ]);
      const content: ContentData = {
        _id: '1',
        _schema: 'root-1',
        children: [{ _id: '2', _schema: 'child-1', label: 'A' }],
      };
      expect(extractContent(content, schemas, 'default')['children']).toEqual([{ _id: '2', _schema: 'child-1', label: 'A' }]);
    });
  });

  describe('rich text emptiness and length', () => {
    it('counts the text characters of a document, across nodes and marks, and of a plain string', () => {
      const twoParagraphs = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Hello ' },
              { type: 'text', text: 'world', marks: [{ type: 'bold' }] },
            ],
          },
          { type: 'paragraph', content: [{ type: 'text', text: '!' }] },
        ],
      };
      expect(richTextLength(twoParagraphs)).toBe(12);
      expect(richTextLength('plain')).toBe(5);
      expect(richTextLength(undefined)).toBe(0);
    });
  });

  describe('collectTranslatableFields', () => {
    function nodeSchema(fields: SchemaField[], id: string): SchemaComponent {
      return { id, name: id, type: SchemaType.NODE, fields } as SchemaComponent;
    }

    it('collects a translatable TEXT field whose target is empty', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      const fields = collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de');

      expect(fields).toHaveLength(1);
      expect(fields[0].content).toBe('Hello');
      expect(fields[0].format).toBe('text');
    });

    it('applies a translation onto the target locale key, leaving the source alone', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')[0].apply('Hallo');

      expect(data['title_i18n_de']).toBe('Hallo');
      expect(data['title']).toBe('Hello');
    });

    it('skips a field whose target already has a value', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello', title_i18n_de: 'Hallo' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toEqual([]);
    });

    it('skips a deprecated field, and the blocks in it: their content is being moved', () => {
      const title = field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true });
      const data: ContentData = {
        _id: 'c1',
        _schema: 'root-1',
        title: 'Hello',
        old: 'Old',
        teaser: { _id: 'b1', _schema: 'banner', title: 'In the old field' },
        body: [{ _id: 'b2', _schema: 'banner', title: 'Kept' }],
      };
      const schemas = [
        rootSchema([
          title,
          { ...title, name: 'old', deprecated: true } as SchemaField,
          field({ name: 'teaser', kind: SchemaFieldKind.SCHEMA, schemas: ['banner'], deprecated: true }),
          field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['banner'] }),
        ]),
        // Deprecating a node says nothing about its blocks' texts: they are still on the website.
        { ...nodeSchema([title], 'banner'), deprecated: true },
      ];

      const texts = collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de').map(it => it.content);
      expect(texts.sort()).toEqual(['Hello', 'Kept']);
    });

    it('includes a filled target when overwrite is requested', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello', title_i18n_de: 'Hallo' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de', { overwrite: true })).toHaveLength(1);
    });

    it('skips fields that are not translatable and kinds that are not text', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello', count: 5 };
      const schemas = [
        rootSchema([
          field({ name: 'title', kind: SchemaFieldKind.TEXT }),
          field({ name: 'count', kind: SchemaFieldKind.NUMBER, translatable: true }),
        ]),
      ];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toEqual([]);
    });

    it('skips a field with no source value', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: '' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toEqual([]);
    });

    it('reads the locale-suffixed key when the source is not the default locale', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello', title_i18n_fr: 'Bonjour' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, 'fr', 'de')[0].content).toBe('Bonjour');
    });

    it('recurses into SCHEMA and SCHEMAS children', () => {
      const data: ContentData = {
        _id: 'c1',
        _schema: 'root-1',
        hero: { _id: 'c2', _schema: 'block', title: 'Hero' },
        rows: [
          { _id: 'c3', _schema: 'block', title: 'One' },
          { _id: 'c4', _schema: 'block', title: 'Two' },
        ],
      };
      const schemas = [
        rootSchema([field({ name: 'hero', kind: SchemaFieldKind.SCHEMA }), field({ name: 'rows', kind: SchemaFieldKind.SCHEMAS })]),
        nodeSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })], 'block'),
      ];

      const fields = collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de');

      expect(fields.map(it => it.content).sort()).toEqual(['Hero', 'One', 'Two']);
    });

    // RICH_TEXT travels as HTML because that is the only shape a provider can translate without
    // flattening the document.
    it('serializes RICH_TEXT to HTML and parses the translation back to a document', () => {
      const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] };
      const data: ContentData = { _id: 'c1', _schema: 'root-1', body: doc };
      const schemas = [rootSchema([field({ name: 'body', kind: SchemaFieldKind.RICH_TEXT, translatable: true })])];

      const fields = collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de');
      expect(fields[0].format).toBe('html');
      expect(fields[0].content).toBe('<p>Hello</p>');

      fields[0].apply('<p>Hallo</p>');

      expect(data['body_i18n_de']).toMatchObject({ type: 'doc' });
      expect((data['body_i18n_de'] as { content: { content: { text: string }[] }[] }).content[0].content[0].text).toBe('Hallo');
    });

    it('skips an empty RICH_TEXT document', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', body: { type: 'doc', content: [{ type: 'paragraph' }] } };
      const schemas = [rootSchema([field({ name: 'body', kind: SchemaFieldKind.RICH_TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toEqual([]);
    });

    // Whitespace is nothing to translate: sending it costs a provider request and returns
    // whitespace back.
    it('skips a source value that is only whitespace', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: '   ' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toEqual([]);
    });

    it('treats a whitespace-only target as empty and fills it', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title: 'Hello', title_i18n_de: '  ' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toHaveLength(1);
    });

    it('skips a RICH_TEXT document whose only text is whitespace', () => {
      const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '   ' }] }] };
      const data: ContentData = { _id: 'c1', _schema: 'root-1', body: doc };
      const schemas = [rootSchema([field({ name: 'body', kind: SchemaFieldKind.RICH_TEXT, translatable: true })])];

      expect(collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de')).toEqual([]);
    });

    // The default locale's value lives under the bare field name, at either end of the translation.
    it('writes to the bare field name when the target is the default locale', () => {
      const data: ContentData = { _id: 'c1', _schema: 'root-1', title_i18n_de: 'Hallo' };
      const schemas = [rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })])];

      const fields = collectTranslatableFields(data, schemas, 'de', CONTENT_DEFAULT_LOCALE.id);
      expect(fields).toHaveLength(1);
      expect(fields[0].content).toBe('Hallo');

      fields[0].apply('Hello');

      expect(data['title']).toBe('Hello');
      expect(data['title_i18n_default']).toBeUndefined();
    });

    it('gives every field a unique id', () => {
      const data: ContentData = {
        _id: 'c1',
        _schema: 'root-1',
        rows: [
          { _id: 'c2', _schema: 'block', title: 'One' },
          { _id: 'c3', _schema: 'block', title: 'Two' },
        ],
      };
      const schemas = [
        rootSchema([field({ name: 'rows', kind: SchemaFieldKind.SCHEMAS })]),
        nodeSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true })], 'block'),
      ];

      const ids = collectTranslatableFields(data, schemas, CONTENT_DEFAULT_LOCALE.id, 'de').map(it => it.id);

      expect(new Set(ids).size).toBe(ids.length);
    });
  });
});
