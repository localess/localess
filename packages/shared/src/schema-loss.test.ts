import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { extractContent, isEmptyRichText } from './content.js';
import type { ContentData } from './models/content.model.js';
import {
  type Schema,
  type SchemaChangeLoss,
  type SchemaExport,
  type SchemaField,
  SchemaFieldKind,
  SchemaType,
} from './models/schema.model.js';
import { lossesIn, possibleLosses, schemaLossEffect, schemaLossKey, type SchemaLossOf, schemasLosing } from './schema-loss.js';

/** One change of the schemas, checked here, on the real server (apps/server) and by the CLI's tests alike. */
interface Scenario {
  name: string;
  before: SchemaExport[];
  /** The schemas as pushed: these replace or join those of `before`. */
  change: SchemaExport[];
  documents: { slug: string; schema: string; data: Record<string, unknown> }[];
  losses: { schema: string; loss: SchemaChangeLoss; documents: string[] }[];
}
const scenarios = JSON.parse(readFileSync(new URL('../test/schema-loss.scenarios.json', import.meta.url), 'utf8')) as Scenario[];

const LOCALES = ['en', 'de'];
const byName = (...schemas: SchemaExport[]) => new Map(schemas.map(it => [it.id, { ...it, name: it.id } as Schema]));

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && !value.length) ||
  (typeof value === 'object' && (value as { type?: string }).type === 'doc' && isEmptyRichText(value));

/** Whether `after` misses, or has otherwise, anything `before` has: `before`'s empty values are nothing. */
function misses(before: unknown, after: unknown): boolean {
  if (isEmpty(before)) return false;
  if (Array.isArray(before)) {
    if (!Array.isArray(after) || after.length < before.length) return true;
    return before.some((it, index) => misses(it, after[index]));
  }
  if (typeof before !== 'object' || before === null) return before !== after;
  if (typeof after !== 'object' || after === null) return true;
  return Object.entries(before).some(([key, value]) => misses(value, (after as Record<string, unknown>)[key]));
}

/** Whether the website misses anything of `data` after the change, in any of `locales`. */
const websiteMisses = (data: ContentData, before: Map<string, Schema>, after: Map<string, Schema>, locales = LOCALES): boolean =>
  locales.some(locale => misses(extractContent(data, before, locale), extractContent(data, after, locale)));

describe('schema loss scenarios', () => {
  it.each(scenarios)('$name', ({ before: stored, change, documents, losses }) => {
    const before = byName(...stored);
    const after = byName(...stored, ...change);
    const found = new Map<string, SchemaLossOf & { documents: string[] }>();
    for (const { slug, schema, data } of documents) {
      const content = { _id: slug, _schema: schema, ...data } as ContentData;
      const lost = lossesIn(content, before, after, LOCALES);
      for (const it of lost) {
        const entry = found.get(schemaLossKey(it)) ?? { ...it, documents: [] };
        entry.documents.push(slug);
        found.set(schemaLossKey(it), entry);
      }
      // Whatever goes or is replaced is said, and only that: a value of another kind is still there.
      expect(websiteMisses(content, before, after), slug).toBe(lost.some(it => schemaLossEffect(it.loss) !== 'stays'));
      if (lost.length) expect(schemasLosing(before, after)).not.toEqual([]);
    }
    const sorted = [...found.values()].map(it => ({ ...it, documents: it.documents.sort() }));
    expect(sorted.sort((a, b) => a.schema.localeCompare(b.schema))).toEqual(losses);
    // Without documents: at least the same.
    const possible = possibleLosses(before, after).map(schemaLossKey);
    for (const it of losses) expect(possible).toContain(schemaLossKey(it));
  });
});

describe('every kind of field changed into every other', () => {
  const paragraph = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }] };
  /** A value each kind stores; blocks are not translatable, so they have no other. */
  const VALUES: Record<SchemaFieldKind, [unknown, unknown?]> = {
    text: ['Hello', 'Hallo'],
    textarea: ['Hello', 'Hallo'],
    richtext: [paragraph, 'A text from before it was rich'],
    markdown: ['# Hello', '# Hallo'],
    number: [0, 5],
    color: ['#ffffff', '#000000'],
    date: ['2026-01-01', '2026-01-02'],
    datetime: ['2026-01-01T10:00', '2026-01-02T10:00'],
    boolean: [false, true],
    option: ['red', 'green'],
    options: [['red'], ['red', 'green']],
    link: [
      { kind: 'LINK', type: 'url', uri: 'https://a' },
      { kind: 'LINK', type: 'url', uri: 'https://b' },
    ],
    reference: [{ kind: 'REFERENCE', uri: 'a' }],
    references: [[{ kind: 'REFERENCE', uri: 'a' }]],
    asset: [
      { kind: 'ASSET', uri: 'a' },
      { kind: 'ASSET', uri: 'b' },
    ],
    assets: [[{ kind: 'ASSET', uri: 'a' }], [{ kind: 'ASSET', uri: 'b' }]],
    schema: [{ _id: 'b', _schema: 'banner', claim: 'New' }],
    schemas: [[{ _id: 'b', _schema: 'banner', claim: 'New' }]],
  };
  const kinds = Object.values(SchemaFieldKind);
  const enums = [
    {
      id: 'colors',
      type: SchemaType.ENUM,
      values: [
        { name: 'Red', value: 'red' },
        { name: 'Green', value: 'green' },
      ],
    },
    { id: 'reds', type: SchemaType.ENUM, values: [{ name: 'Red', value: 'red' }] },
    { id: 'banner', type: SchemaType.NODE, fields: [{ name: 'claim', kind: SchemaFieldKind.TEXT }] },
  ] as SchemaExport[];
  const field = (kind: SchemaFieldKind, translatable: boolean, source: string) =>
    ({ name: 'x', kind, translatable, source, schemas: ['banner'] }) as SchemaField;
  const page = (it: SchemaField) => byName(...enums, { id: 'page', type: SchemaType.ROOT, fields: [it] });

  it.each(kinds)('from %s: nothing goes without being said, and nothing is said that stays', from => {
    for (const to of kinds)
      for (const [translated, stays] of [
        [true, true],
        [true, false],
        [false, true],
        [false, false],
      ])
        for (const source of ['colors', 'reds']) {
          const before = page(field(from, translated, 'colors'));
          const after = page(field(to, stays, source));
          const [value, other] = VALUES[from];
          for (const data of [{ x: value }, { x_i18n_de: other }, { x: value, x_i18n_de: other }, { x: other, x_i18n_de: other }, {}]) {
            const content = { _id: 'p', _schema: 'page', ...data } as ContentData;
            const losses = lossesIn(content, before, after, LOCALES).map(it => it.loss.reason);
            const label = JSON.stringify({ from, to, translated, stays, source, data, losses });
            // One block and a text both show `{…}`: a field that leaves the blocks is a loss whatever is served.
            const leavesBlocks = from !== to && (from === SchemaFieldKind.SCHEMA || from === SchemaFieldKind.SCHEMAS);
            const said = losses.some(it => schemaLossEffect({ reason: it }) === 'goes');
            // Translatable from now on: a translation left from an earlier time is back, over the shared value. Nothing goes.
            const restored = !translated && stays;
            if (websiteMisses(content, before, after, restored ? ['en'] : LOCALES)) expect(said, label).toBe(true);
            else if (!leavesBlocks) expect(said, label).toBe(false);
            // It is said exactly when the website shows something else than it would without that translation.
            const german = (it: Record<string, unknown>) => extractContent({ _id: 'p', _schema: 'page', ...it }, after, 'de');
            const changes = restored && JSON.stringify(german(data)) !== JSON.stringify(german({ ...data, x_i18n_de: undefined }));
            expect(losses.includes('translations-restored'), label).toBe(changes);
            if (losses.length) expect(schemasLosing(before, after), label).toEqual(['page']);
          }
        }
  });

  it('says a value that stays, but as the new kind does not have it, unless it reads as text', () => {
    const mismatches = (from: SchemaFieldKind) =>
      kinds.filter(to =>
        lossesIn(
          { _id: 'p', _schema: 'page', x: VALUES[from][0] } as ContentData,
          page(field(from, false, 'colors')),
          page(field(to, false, 'colors')),
          LOCALES,
        ).some(it => it.loss.reason === 'kind-mismatch'),
      );

    expect(mismatches(SchemaFieldKind.DATE)).toEqual([
      'richtext',
      'number',
      'color',
      'datetime',
      'boolean',
      'link',
      'reference',
      'references',
      'asset',
      'assets',
    ]);
    expect(mismatches(SchemaFieldKind.NUMBER)).toContain('text');
    expect(mismatches(SchemaFieldKind.LINK)).toContain('asset');
    expect(mismatches(SchemaFieldKind.SCHEMAS)).toEqual([]);
  });
});

describe('possibleLosses', () => {
  const page = (...fields: Partial<SchemaField>[]) => ({ id: 'page', type: SchemaType.ROOT, fields }) as SchemaExport;
  const colors = (...values: string[]) =>
    ({ id: 'colors', type: SchemaType.ENUM, values: values.map(value => ({ name: value, value })) }) as SchemaExport;

  it('goes by schema, field, listed schema and enum value, in the order they are stored', () => {
    const before = byName(
      page(
        { name: 'title', kind: SchemaFieldKind.TEXT, translatable: true },
        { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['a', 'b', 'c'] },
        { name: 'lead', kind: SchemaFieldKind.TEXT },
      ),
      colors('red', 'green', 'blue'),
    );
    const after = byName(
      page({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['b'] }, { name: 'title', kind: SchemaFieldKind.NUMBER }),
      colors('green'),
    );

    expect(possibleLosses(before, after)).toEqual([
      { schema: 'page', loss: { reason: 'kind-mismatch', field: 'title' } },
      { schema: 'page', loss: { reason: 'untranslated', field: 'title' } },
      { schema: 'page', loss: { reason: 'schema-unlisted', field: 'body', schema: 'a' } },
      { schema: 'page', loss: { reason: 'schema-unlisted', field: 'body', schema: 'c' } },
      { schema: 'page', loss: { reason: 'field-removed', field: 'lead' } },
      { schema: 'colors', loss: { reason: 'value-removed', value: 'red' } },
      { schema: 'colors', loss: { reason: 'value-removed', value: 'blue' } },
    ]);
    expect(possibleLosses(before, before)).toEqual([]);
  });

  it('looks into the schemas that use an enum, also one that was missing until now', () => {
    const color = page({ name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors' });
    const other = { id: 'other', type: SchemaType.ROOT, fields: [{ name: 'title', kind: SchemaFieldKind.TEXT }] } as SchemaExport;

    expect(schemasLosing(byName(color, other, colors('red')), byName(color, other, colors()))).toEqual(['page']);
    expect(schemasLosing(byName(color, other, colors('red')), byName(color, other, colors('red', 'blue')))).toEqual([]);
    // Without its enum, a field serves whatever is stored.
    expect(schemasLosing(byName(color, other), byName(color, other, colors('red')))).toEqual(['page']);
    expect(lossesIn({ _id: 'p', _schema: 'page', color: 'green' }, byName(color), byName(color, colors('red')), LOCALES)).toEqual([
      { schema: 'colors', loss: { reason: 'value-removed', value: 'green' } },
    ]);
  });
});

describe('translations that come back', () => {
  const page = (translatable: boolean) =>
    byName({ id: 'page', type: SchemaType.ROOT, fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, translatable }] });
  const restored = (data: Record<string, unknown>) =>
    lossesIn({ _id: 'p', _schema: 'page', ...data }, page(false), page(true), LOCALES).map(it => it.loss.reason);

  it('are said when they change what the website shows, an empty one that hides the text too', () => {
    expect(restored({ title: 'New', title_i18n_de: 'Alt' })).toEqual(['translations-restored']);
    expect(restored({ title_i18n_de: 'Alt' })).toEqual(['translations-restored']);
    expect(restored({ title: 'New', title_i18n_de: '' })).toEqual(['translations-restored']);
  });

  it('are not when nothing changes: the same text, none, or one of a locale the space no longer has', () => {
    expect(restored({ title: 'Same', title_i18n_de: 'Same' })).toEqual([]);
    expect(restored({ title: 'New' })).toEqual([]);
    expect(restored({ title: '', title_i18n_de: '' })).toEqual([]);
    expect(restored({ title: 'New', title_i18n_fr: 'Vieux' })).toEqual([]);
  });

  it('are possible for a field that becomes translatable, not for one that stays or is new', () => {
    expect(possibleLosses(page(false), page(true))).toEqual([
      { schema: 'page', loss: { reason: 'translations-restored', field: 'title' } },
    ]);
    expect(possibleLosses(page(true), page(true))).toEqual([]);
    expect(possibleLosses(byName({ id: 'page', type: SchemaType.ROOT, fields: [] }), page(true))).toEqual([]);
  });
});

describe('lossesIn', () => {
  const text = (name: string) => ({ name, kind: SchemaFieldKind.TEXT }) as SchemaField;
  const blocks = (name: string, schemas: string[]) => ({ name, kind: SchemaFieldKind.SCHEMAS, schemas }) as SchemaField;
  const page = { id: 'page', type: SchemaType.ROOT, fields: [blocks('body', ['card'])] } as SchemaExport;
  const card = (...fields: SchemaField[]) => ({ id: 'card', type: SchemaType.NODE, fields }) as SchemaExport;
  const before = byName(page, card(text('heading'), blocks('items', ['card'])));
  const after = byName(page, card(blocks('items', ['card'])));
  const finds = (data: Record<string, unknown>) => lossesIn({ _id: 'p', _schema: 'page', ...data }, before, after, LOCALES).length > 0;

  it('looks only along what is served', () => {
    const heading = { _id: 'c', _schema: 'card', heading: 'Hi' };
    expect(finds({ body: [heading] })).toBe(true);
    // The legacy key of a block's schema.
    expect(finds({ body: [{ _id: 'c', schema: 'card', heading: 'Hi' }] })).toBe(true);
    // Under a key the schema has no field for, one block where a list is served, a block of a schema that is gone.
    expect(finds({ old: [heading] })).toBe(false);
    expect(finds({ body: heading })).toBe(false);
    expect(finds({ body: [{ _id: 'g', _schema: 'gone', items: [heading] }] })).toBe(false);
  });

  it('counts what the content holds itself, not what every object inherits', () => {
    const named = byName({ id: 'page', type: SchemaType.ROOT, fields: [text('constructor'), text('toString')] });
    const none = byName({ id: 'page', type: SchemaType.ROOT, fields: [] });
    const content = { _id: 'p', _schema: 'page' } as ContentData;
    expect(lossesIn(content, named, none, LOCALES)).toEqual([]);
    expect(extractContent(content, named, 'en')).toEqual(content);
    expect(lossesIn({ ...content, constructor: 'Acme' }, named, none, LOCALES)).toHaveLength(1);
  });

  it('answers a loss once, however many blocks have it', () => {
    const heading = { _id: 'c', _schema: 'card', heading: 'Hi' };
    expect(lossesIn({ _id: 'p', _schema: 'page', body: [heading, heading] }, before, after, LOCALES)).toHaveLength(1);
  });

  it('walks blocks nested thousands of levels deep', () => {
    let nested: Record<string, unknown> = { _id: 'c', _schema: 'card', heading: 'Deep' };
    for (let i = 0; i < 20_000; i++) nested = { _id: 'c', _schema: 'card', items: [nested] };
    expect(finds({ body: [nested] })).toBe(true);
  });
});
