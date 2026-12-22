import { describe, expect, it } from 'vitest';

import { legacyPointerKind, legacySchemaKinds, lowerKind } from './legacy-kinds.js';

describe('lowerKind', () => {
  it('spells an upper-case kind in lower case, without separators', () => {
    expect(lowerKind('RICH_TEXT')).toBe('richtext');
    expect(lowerKind('DATETIME')).toBe('datetime');
    expect(lowerKind('ROOT')).toBe('root');
    expect(lowerKind('text')).toBe('text');
  });

  it('keeps anything but a string', () => {
    expect(lowerKind(undefined)).toBeUndefined();
    expect(lowerKind(3)).toBe(3);
  });
});

describe('legacySchemaKinds', () => {
  it("lowers a schema's type and its fields' kinds, keeping the rest", () => {
    const schema = {
      id: 'page',
      type: 'ROOT',
      previewField: 'title',
      fields: [
        { name: 'title', kind: 'TEXT', translatable: true },
        { name: 'body', kind: 'RICH_TEXT' },
        { name: 'blocks', kind: 'SCHEMAS', schemas: ['card'] },
      ],
    };
    expect(legacySchemaKinds(schema)).toEqual({
      id: 'page',
      type: 'root',
      previewField: 'title',
      fields: [
        { name: 'title', kind: 'text', translatable: true },
        { name: 'body', kind: 'richtext' },
        { name: 'blocks', kind: 'schemas', schemas: ['card'] },
      ],
    });
    expect(schema.type).toBe('ROOT');
  });

  it('lowers the file types of asset fields', () => {
    expect(
      legacySchemaKinds({
        id: 'gallery',
        type: 'NODE',
        fields: [
          { name: 'cover', kind: 'ASSET', fileType: 'IMAGE' },
          { name: 'media', kind: 'ASSETS', fileTypes: ['VIDEO', 'AUDIO'] },
        ],
      }),
    ).toEqual({
      id: 'gallery',
      type: 'node',
      fields: [
        { name: 'cover', kind: 'asset', fileType: 'image' },
        { name: 'media', kind: 'assets', fileTypes: ['video', 'audio'] },
      ],
    });
  });

  it('leaves an enum schema its values, and what is not a schema alone', () => {
    expect(legacySchemaKinds({ id: 'colors', type: 'ENUM', values: [{ name: 'Red', value: 'RED' }] })).toEqual({
      id: 'colors',
      type: 'enum',
      values: [{ name: 'Red', value: 'RED' }],
    });
    expect(legacySchemaKinds(null)).toBeNull();
    expect(legacySchemaKinds({ id: 'odd', fields: [null, { name: 'x' }] })).toEqual({ id: 'odd', fields: [null, { name: 'x' }] });
  });
});

describe('legacyPointerKind', () => {
  it('lowers the kind of a link, a reference and an asset, and of each in a list', () => {
    expect(legacyPointerKind({ kind: 'LINK', type: 'url', uri: 'https://example.com' })).toEqual({
      kind: 'link',
      type: 'url',
      uri: 'https://example.com',
    });
    expect(legacyPointerKind({ kind: 'REFERENCE', uri: 'c1' })).toEqual({ kind: 'reference', uri: 'c1' });
    expect(
      legacyPointerKind([
        { kind: 'ASSET', uri: 'a1' },
        { kind: 'asset', uri: 'a2' },
      ]),
    ).toEqual([
      { kind: 'asset', uri: 'a1' },
      { kind: 'asset', uri: 'a2' },
    ]);
  });

  it('leaves a block, an unknown kind and plain values alone', () => {
    const block = { _id: 'b1', _schema: 'card', kind: 'LINK' };
    expect(legacyPointerKind(block)).toBe(block);
    expect(legacyPointerKind({ kind: 'toString' })).toEqual({ kind: 'toString' });
    expect(legacyPointerKind({ kind: 'OTHER', uri: 'x' })).toEqual({ kind: 'OTHER', uri: 'x' });
    expect(legacyPointerKind('LINK')).toBe('LINK');
    expect(legacyPointerKind(['a', 'b'])).toEqual(['a', 'b']);
  });
});
