import { isReservedSchemaName, Schema, SchemaField, SchemaFieldKind, SchemaType, TokenType } from '@localess/shared';
import { zContentValue } from '@localess/shared/zod';
import { describe, expect, it } from 'vitest';

import { parseApiToken } from '../../../shared/utils/api-token-format.js';
import { fieldToOpenApiSchemaDefinition, generateOpenApi } from './open-api.js';

/** Minimal ROOT schema so the generator has something to derive ContentData from. */
const schemas = new Map<string, Schema>([['page', { id: 'page', name: 'Page', type: SchemaType.ROOT, fields: [] } as unknown as Schema]]);

/**
 * Declared property names of a component, flattening `allOf`.
 * Deliberately structural: serializing and string-matching would also hit the `example` block,
 * which is how an earlier version of this test passed while the property was missing.
 */
function declaredProperties(schema: unknown): string[] {
  if (!schema || typeof schema !== 'object') return [];
  const node = schema as { properties?: Record<string, unknown>; allOf?: unknown[] };
  const own = node.properties ? Object.keys(node.properties) : [];
  const inherited = (node.allOf ?? []).flatMap(member => declaredProperties(member));
  return [...own, ...inherited];
}

/** Collect every `$ref` string in the document, at any depth. */
function collectRefs(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach(item => collectRefs(item, found));
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === '$ref' && typeof value === 'string') found.push(value);
      else collectRefs(value, found);
    }
  }
  return found;
}

describe('generateOpenApi', () => {
  const doc = generateOpenApi(schemas);
  const components = doc.components?.schemas ?? {};

  it('documents the token parameter as a public or preview token, with a real-looking example', () => {
    const tokenParams = Object.values(doc.paths ?? {})
      .flatMap(item =>
        Object.values(item as Record<string, { parameters?: { name?: string; description?: string; schema?: { example?: unknown } }[] }>),
      )
      .flatMap(operation => operation.parameters ?? [])
      .filter(param => param.name === 'token');

    expect(tokenParams.length).toBeGreaterThan(0);
    for (const param of tokenParams) {
      // A value the server would accept as a public token (prefix and checksum), not a Firebase-era one.
      expect(parseApiToken(param.schema?.example)).toBe(TokenType.PUBLIC);
      expect(param.description).toMatch(/public/i);
      expect(param.description).toMatch(/preview/i);
    }
  });

  it('offers version=draft on every CDN read that has a draft: translations, links and contents', () => {
    type Operation = { get?: { parameters?: { name?: string; schema?: { enum?: string[] } }[] } };
    const paths = doc.paths as Record<string, Operation>;
    const reads = Object.keys(paths).filter(path => /\/(translations\/\{locale\}|links|contents\/.+)$/.test(path));
    expect(reads).toContain('/api/cdn/v1/spaces/{spaceId}/links');
    for (const path of reads) {
      const version = paths[path].get?.parameters?.find(param => param.name === 'version');
      expect(version?.schema?.enum, path).toEqual(['published', 'draft']);
    }
  });

  it('every $ref resolves to a declared component', () => {
    const dangling = collectRefs(doc)
      .filter(ref => ref.startsWith('#/components/schemas/'))
      .map(ref => ref.replace('#/components/schemas/', ''))
      .filter(name => !(name in components));
    expect(dangling).toEqual([]);
  });

  it('References reuses Content as its value type', () => {
    // Deliberately not a dedicated schema: `References` is a shared shape, so what a value
    // actually carries is described per endpoint instead — see its own description below.
    const references = components['LocalessReferences'] as { additionalProperties?: { $ref?: string } };
    expect(references.additionalProperties?.$ref).toBe('#/components/schemas/LocalessContent');
  });

  it('the References description records the endpoint behaviour', () => {
    // The stripping and the one-level rule are endpoint behaviour, so they must be documented
    // somewhere a consumer reading the spec will see them.
    const description = (components['LocalessReferences'] as { description?: string }).description ?? '';
    expect(description).toMatch(/one level deep/i);
    expect(description).toMatch(/stripped/i);
    expect(description).toMatch(/uri/i);
  });

  it('ContentRichText and ContentRichTextMark declare every key the editor stores', () => {
    expect(declaredProperties(components['LocalessContentRichText'])).toEqual(['type', 'content', 'text', 'marks', 'attrs']);
    expect(declaredProperties(components['LocalessContentRichTextMark'])).toEqual(['type', 'attrs']);
    const { marks } = (components['LocalessContentRichText'] as { properties: Record<string, { items?: { $ref?: string } }> }).properties;
    expect(marks.items?.$ref).toBe('#/components/schemas/LocalessContentRichTextMark');
  });

  it('every fixed component has a reserved name, so that no new schema takes it', () => {
    const fixed = Object.keys(components).filter(name => name !== 'Page');
    expect(fixed.length).toBeGreaterThan(0);
    expect(fixed.filter(name => !isReservedSchemaName(name))).toEqual([]);
  });

  const schema = (id: string, type: SchemaType, fields: object[] = []) =>
    [id, { id, name: id, type, fields }] as unknown as [string, Schema];
  type Components = Record<string, { properties: Record<string, unknown>; oneOf?: unknown }>;
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

  it('a schema takes the plain name of a fixed component', () => {
    const own = generateOpenApi(new Map([schema('content', SchemaType.ROOT), schema('assets', SchemaType.NODE)])).components
      ?.schemas as Components;
    expect(own['Content'].properties).toMatchObject({ _schema: { enum: ['content'] } });
    expect(own['Assets'].properties).toMatchObject({ _schema: { enum: ['assets'] } });
    expect(own['LocalessContentData'].oneOf).toEqual([ref('Content')]);
  });

  it('a stored schema that has the name of a fixed component gets another, in every $ref to it', () => {
    const clashing = generateOpenApi(
      new Map([
        schema('LocalessContent', SchemaType.ROOT, [
          { name: 'block', kind: SchemaFieldKind.SCHEMA, schemas: ['localessAssets', 'card'] },
          { name: 'blocks', kind: SchemaFieldKind.SCHEMAS, schemas: ['localessAssets'] },
          { name: 'option', kind: SchemaFieldKind.OPTION, source: 'localessReferences' },
          { name: 'options', kind: SchemaFieldKind.OPTIONS, source: 'localessReferences' },
        ]),
        schema('localessAssets', SchemaType.NODE),
        schema('card', SchemaType.NODE),
        schema('localessReferences', SchemaType.ENUM),
      ]),
    ).components?.schemas as Components;

    for (const name of Object.keys(components).filter(name => !['Page', 'LocalessContentData'].includes(name))) {
      expect(clashing[name], name).toEqual(components[name]);
    }
    expect(clashing['LocalessContentData'].oneOf).toEqual([ref('LocalessContent2')]);
    expect(clashing['LocalessContent2'].properties).toMatchObject({
      _schema: { enum: ['LocalessContent'] },
      block: { oneOf: [ref('LocalessAssets2'), ref('Card')] },
      blocks: { items: { oneOf: [ref('LocalessAssets2')] } },
      option: ref('LocalessReferences2'),
      options: { items: ref('LocalessReferences2') },
    });
    expect(clashing['LocalessAssets2'].properties).toMatchObject({ _schema: { enum: ['localessAssets'] } });
    expect(clashing['LocalessReferences2']).toMatchObject({ type: 'string' });
  });

  it('names each component as type generate names its type: the PascalCase of the schema name, a clash getting 2', () => {
    const own = generateOpenApi(
      new Map([
        schema('page', SchemaType.ROOT, [
          { name: 'blocks', kind: SchemaFieldKind.SCHEMAS, schemas: ['hero-banner', 'HeroBanner', 'blog.post'] },
          { name: 'size', kind: SchemaFieldKind.OPTION, source: 'button_size' },
        ]),
        schema('hero-banner', SchemaType.NODE),
        schema('HeroBanner', SchemaType.NODE),
        schema('blog.post', SchemaType.NODE),
        schema('HTMLBlock', SchemaType.NODE),
        schema('button_size', SchemaType.ENUM),
      ]),
    ).components?.schemas as Components;
    expect(Object.keys(own).filter(name => !name.startsWith('Localess'))).toEqual([
      'Page',
      'HeroBanner2',
      'HeroBanner',
      'BlogPost',
      'HTMLBlock',
      'ButtonSize',
    ]);
    expect(own['Page'].properties).toMatchObject({
      blocks: { items: { oneOf: [ref('HeroBanner2'), ref('HeroBanner'), ref('BlogPost')] } },
      size: ref('ButtonSize'),
    });
    expect(own['HeroBanner2'].properties).toMatchObject({ _schema: { enum: ['hero-banner'] } });
    expect(own['HeroBanner'].properties).toMatchObject({ _schema: { enum: ['HeroBanner'] } });
  });

  it('maps each _schema value to the component of that schema: in LocalessContentData, a block and a list of blocks', () => {
    const own = generateOpenApi(
      new Map([
        schema('docArticle', SchemaType.ROOT, [
          { name: 'block', kind: SchemaFieldKind.SCHEMA, schemas: ['card', 'hero-banner'] },
          { name: 'blocks', kind: SchemaFieldKind.SCHEMAS, schemas: ['localessAssets'] },
        ]),
        schema('page', SchemaType.ROOT),
        schema('card', SchemaType.NODE),
        schema('hero-banner', SchemaType.NODE),
        schema('localessAssets', SchemaType.NODE),
      ]),
    ).components?.schemas as Components;
    type Union = { oneOf: { $ref: string }[]; discriminator: { propertyName: string; mapping: Record<string, string> } };
    const { block, blocks } = own['DocArticle'].properties as { block: Union; blocks: { items: Union } };
    const unions: [Union, string[]][] = [
      [own['LocalessContentData'] as unknown as Union, ['docArticle', 'page']],
      [block, ['card', 'hero-banner']],
      [blocks.items, ['localessAssets']],
    ];

    for (const [{ oneOf, discriminator }, ids] of unions) {
      expect(discriminator.propertyName).toBe('_schema');
      expect(Object.keys(discriminator.mapping)).toEqual(ids);
      expect(Object.values(discriminator.mapping)).toEqual(oneOf.map(it => it.$ref));
      for (const [id, component] of Object.entries(discriminator.mapping)) {
        expect(own[component.replace('#/components/schemas/', '')].properties, id).toMatchObject({ _schema: { enum: [id] } });
      }
    }
    expect(blocks.items.discriminator.mapping).toEqual({ localessAssets: '#/components/schemas/LocalessAssets2' });
  });

  it('the ContentRichText example is a value the server stores, with declared attributes only', () => {
    const { example, properties } = components['LocalessContentRichText'] as { example: unknown; properties: Record<string, unknown> };
    expect(zContentValue.safeParse(example).success).toBe(true);
    const nodeAttrs = declaredProperties(properties['attrs']);
    const markAttrs = declaredProperties(
      (components['LocalessContentRichTextMark'] as { properties: Record<string, unknown> }).properties['attrs'],
    );
    type Part = { attrs?: object; content?: Part[]; marks?: Part[] };
    const undeclared = ({ attrs = {}, content = [], marks = [] }: Part, declared: string[]): string[] => [
      ...Object.keys(attrs).filter(name => !declared.includes(name)),
      ...content.flatMap(node => undeclared(node, nodeAttrs)),
      ...marks.flatMap(mark => undeclared(mark, markAttrs)),
    ];
    expect(undeclared(example as Part, nodeAttrs)).toEqual([]);
  });

  it('Content declares locale — the API always returns it', () => {
    expect(declaredProperties(components['LocalessContent'])).toContain('locale');
  });

  it('Content is always a document; ContentMetadata, which Links lists, is a folder or a document', () => {
    type Kind = { properties: { kind: { enum: string[] } }; required: string[] };
    const own = (components['LocalessContent'] as { allOf: unknown[] }).allOf[1] as Kind;
    expect(own.properties.kind.enum).toEqual(['document']);
    expect(own.required).toContain('kind');
    expect((components['LocalessContentMetadata'] as Kind).properties.kind.enum).toEqual(['folder', 'document']);
  });

  it('the examples have the ids and the keys of what the API answers', () => {
    type Example = Record<string, unknown>;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const example = (name: string) => (components[name] as { example: Example }).example;
    const required = (name: string): string[] => {
      const { required: own = [], allOf = [] } = components[name] as {
        required?: string[];
        allOf?: { $ref?: string; required?: string[] }[];
      };
      return [...own, ...allOf.flatMap(it => (it.$ref ? required(it.$ref.replace('#/components/schemas/', '')) : (it.required ?? [])))];
    };
    for (const [map, item] of [
      ['LocalessLinks', 'LocalessContentMetadata'],
      ['LocalessAssets', 'LocalessAssetMetadata'],
      ['LocalessReferences', 'LocalessContent'],
    ]) {
      const entries = [...Object.entries(example(map)), [example(item)['id'], example(item)]] as [string, Example][];
      for (const [id, value] of entries) {
        expect(id).toMatch(uuid);
        expect(value['id']).toBe(id);
        expect(Object.keys(value)).toEqual(expect.arrayContaining(required(item)));
        if (item === 'LocalessContent') expect(value['data']).toMatchObject({ _schema: 'docArticle' });
      }
    }
    for (const name of ['LocalessContentAsset', 'LocalessContentLink', 'LocalessContentReference']) {
      expect(example(name)['uri'], name).toMatch(uuid);
    }
  });

  it('Links still points at ContentMetadata', () => {
    const links = components['LocalessLinks'] as { additionalProperties?: { $ref?: string } };
    expect(links.additionalProperties?.$ref).toBe('#/components/schemas/LocalessContentMetadata');
  });

  it('ContentMetadata does not declare locale — it types Links, which carries none', () => {
    expect(declaredProperties(components['LocalessContentMetadata'])).not.toContain('locale');
    expect((components['LocalessContentMetadata'] as { required?: string[] }).required ?? []).not.toContain('locale');
  });

  it('describes COLOR, DATE and DATETIME values by the format the editor stores', () => {
    const [, color] = fieldToOpenApiSchemaDefinition({ name: 'c', kind: SchemaFieldKind.COLOR });
    const [, date] = fieldToOpenApiSchemaDefinition({ name: 'd', kind: SchemaFieldKind.DATE });
    const [, dateTime] = fieldToOpenApiSchemaDefinition({ name: 't', kind: SchemaFieldKind.DATETIME });
    const pattern = (schema: unknown) => new RegExp((schema as { pattern: string }).pattern);

    expect(color).not.toHaveProperty('format');
    expect(pattern(color).test('#ff00aa')).toBe(true);
    expect(pattern(color).test('#FF00AA')).toBe(false);
    expect(date).toMatchObject({ type: 'string', format: 'date' });
    expect(dateTime).not.toHaveProperty('format');
    expect(pattern(dateTime).test('2026-05-05T18:00')).toBe(true);
    expect(pattern(dateTime).test('2026-05-05T18:00:30')).toBe(true);
    expect(pattern(dateTime).test('2026-05-05T18:00Z')).toBe(false);
  });

  it.each([
    { kind: SchemaFieldKind.OPTIONS, source: 'sizes' },
    { kind: SchemaFieldKind.REFERENCES },
    { kind: SchemaFieldKind.ASSETS },
    { kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] },
  ])('gives the count limits of a $kind field, the minimum only where an empty list is none', field => {
    const definitionOf = (it: object) => fieldToOpenApiSchemaDefinition({ name: 'list', ...field, ...it } as SchemaField)[1];

    expect(definitionOf({ required: true, minValues: 2, maxValues: 5 })).toMatchObject({ type: 'array', minItems: 2, maxItems: 5 });
    const optional = definitionOf({ description: 'The list', minValues: 2, maxValues: 5 });
    expect(optional).toMatchObject({ maxItems: 5, description: 'The list\n\nEmpty, or at least 2 entries.' });
    expect((optional as { minItems?: number }).minItems).toBeUndefined();
    expect(JSON.parse(JSON.stringify(definitionOf({ maxValues: 0 })))).not.toHaveProperty('maxItems');
  });

  it('says the earliest and latest date in the description, of a deprecated field too', () => {
    const limits = { minDate: '2026-01-01', maxDate: '2026-12-31' };
    const [, day] = fieldToOpenApiSchemaDefinition({ name: 'day', kind: SchemaFieldKind.DATE, description: 'The day', ...limits });
    const [, from] = fieldToOpenApiSchemaDefinition({ name: 'from', kind: SchemaFieldKind.DATETIME, minDate: '2026-01-01T09:00' });
    const page = {
      id: 'page',
      name: 'Page',
      type: SchemaType.ROOT,
      fields: [{ name: 'day', kind: SchemaFieldKind.DATE, ...limits, deprecated: true, deprecatedDescription: 'Use starts' }],
    } as unknown as Schema;
    const component = generateOpenApi(new Map([['page', page]])).components?.schemas?.['Page'] as { properties: Record<string, object> };

    expect(day).toMatchObject({ description: 'The day\n\nNot before 2026-01-01. Not after 2026-12-31.' });
    expect(from).toMatchObject({ description: 'Not before 2026-01-01T09:00.' });
    expect(component.properties['day']).toMatchObject({
      description: 'Not before 2026-01-01. Not after 2026-12-31.\n\nDeprecated: Use starts',
    });
  });

  it('marks a deprecated field, says what its message says, and never requires it', () => {
    const page = {
      id: 'page',
      name: 'Page',
      type: SchemaType.ROOT,
      fields: [
        { name: 'title', kind: SchemaFieldKind.TEXT, required: true },
        {
          name: 'old',
          kind: SchemaFieldKind.TEXT,
          required: true,
          description: 'The title',
          deprecated: true,
          deprecatedDescription: 'Use title',
        },
        { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', deprecated: true },
      ],
    } as unknown as Schema;
    const colors = { id: 'colors', name: 'Colors', type: SchemaType.ENUM, values: [{ name: 'Red', value: 'red' }] } as unknown as Schema;
    const document = generateOpenApi(
      new Map([
        ['page', page],
        ['colors', colors],
      ]),
    );
    const component = document.components?.schemas?.['Page'] as { required: string[]; properties: Record<string, object> };

    expect(component.required).toEqual(['_id', '_schema', 'title']);
    expect(component.properties['title']).not.toHaveProperty('deprecated');
    expect(component.properties['old']).toMatchObject({
      type: 'string',
      deprecated: true,
      description: 'The title\n\nDeprecated: Use title',
    });
    // OpenAPI 3.0 ignores what stands next to a $ref.
    expect(component.properties['color']).toEqual({ deprecated: true, allOf: [{ $ref: '#/components/schemas/Colors' }] });
  });

  it('marks a deprecated schema and enum, names deprecated values, and requires nothing that has only those', () => {
    const deprecation = { deprecated: true, deprecatedDescription: 'Use article' };
    const schemas = [
      {
        name: 'page',
        type: SchemaType.ROOT,
        description: 'A page',
        ...deprecation,
        fields: [
          { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', required: true },
          { name: 'size', kind: SchemaFieldKind.OPTION, source: 'sizes', required: true },
          { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'], required: true },
        ],
      },
      { name: 'card', type: SchemaType.NODE, deprecated: true },
      {
        name: 'colors',
        type: SchemaType.ENUM,
        values: [{ name: 'Red', value: 'red', deprecated: true, deprecatedDescription: 'Use blue' }],
      },
      {
        name: 'sizes',
        type: SchemaType.ENUM,
        ...deprecation,
        values: [
          { name: 'S', value: 'small', deprecated: true },
          { name: 'L', value: 'large' },
        ],
      },
    ] as unknown as Schema[];
    const components = generateOpenApi(new Map(schemas.map(it => [it.name, it]))).components?.schemas;

    expect(components?.['Page']).toMatchObject({
      deprecated: true,
      description: 'A page\n\nDeprecated: Use article',
      required: ['_id', '_schema', 'size'],
    });
    expect(components?.['Card']).toMatchObject({ deprecated: true });
    expect(components?.['Colors']).not.toHaveProperty('deprecated');
    expect(components?.['Colors']).toMatchObject({ enum: ['red'], description: 'Deprecated value `red`: Use blue' });
    expect(components?.['Sizes']).toMatchObject({ deprecated: true, description: 'Deprecated: Use article\n\nDeprecated value `small`' });
  });

  it('is a well-formed OpenAPI 3.0 document', () => {
    expect(doc.openapi).toMatch(/^3\.0/);
    expect(doc.info?.title).toBeTruthy();
    expect(doc.info?.version).toBeTruthy();
    expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(0);
  });
});
