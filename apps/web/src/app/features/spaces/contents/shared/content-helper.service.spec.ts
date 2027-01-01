import { TestBed } from '@angular/core/testing';
import { FormArray, FormGroup } from '@angular/forms';
import {
  CONTENT_DEFAULT_LOCALE,
  ContentAsset,
  ContentData,
  ContentReference,
  Schema,
  SchemaComponent,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { describe, expect, it } from 'vitest';
import { ContentHelperService } from './content-helper.service';

function field(partial: Partial<SchemaField> & Pick<SchemaField, 'name' | 'kind'>): SchemaField {
  return partial as SchemaField;
}

function rootSchema(fields: SchemaField[], id = 'root-1'): SchemaComponent {
  return { id, name: id, type: SchemaType.ROOT, fields } as SchemaComponent;
}

function nodeSchema(fields: SchemaField[], id: string): SchemaComponent {
  return { id, name: id, type: SchemaType.NODE, fields } as SchemaComponent;
}

/** For the fields that name none. */
const NO_SCHEMAS = new Map<string, Schema>();

function setup() {
  return { service: TestBed.inject(ContentHelperService) };
}

describe('ContentHelperService', () => {
  describe('generateSchemaForm', () => {
    it('builds a required control only when the field is required and locale is default', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, required: true })]);

      const requiredOnDefault = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      expect(requiredOnDefault.controls['title'].errors).toEqual({ required: true });

      const notRequiredOnNonDefault = service.generateSchemaForm(schema, NO_SCHEMAS, false);
      expect(notRequiredOnNonDefault.controls['title'].errors).toBeNull();
    });

    it('requires no value of a deprecated field, whatever its kind', () => {
      const { service } = setup();
      const kinds = Object.values(SchemaFieldKind);
      const schema = rootSchema(kinds.map(kind => field({ name: kind, kind, required: true, deprecated: true })));

      expect(service.generateSchemaForm(schema, NO_SCHEMAS, true).valid).toBe(true);
      expect(service.validateContent({ _id: '1', _schema: 'root-1' }, [schema], CONTENT_DEFAULT_LOCALE.id)).toEqual([]);
    });

    it('requires no value while all it could be filled with is deprecated', () => {
      const { service } = setup();
      const schema = rootSchema([
        field({ name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', required: true }),
        field({ name: 'colors', kind: SchemaFieldKind.OPTIONS, source: 'colors', required: true }),
        field({ name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['banner'], required: true }),
        field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['banner', 'card'], required: true }),
      ]);
      const colors = (...deprecated: boolean[]) =>
        ({
          name: 'colors',
          type: SchemaType.ENUM,
          values: deprecated.map((it, i) => ({ name: `${i}`, value: `v${i}`, deprecated: it })),
        }) as Schema;
      const node = (id: string, deprecated: boolean): Schema => ({ ...nodeSchema([], id), deprecated });
      const missing = (...others: Schema[]) =>
        service.validateContent({ _id: '1', _schema: 'root-1' }, [schema, ...others], CONTENT_DEFAULT_LOCALE.id).map(it => it.fieldName);

      expect(missing(colors(true, true), node('banner', true), node('card', true))).toEqual([]);
      expect(missing(colors(true, false), node('banner', true), node('card', false))).toEqual(['color', 'colors', 'body']);
      expect(missing(colors(false), node('banner', false), node('card', true))).toEqual(['color', 'colors', 'hero', 'body']);
    });

    it('applies minLength/maxLength validators for text-like fields', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, minLength: 3, maxLength: 5 })]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      form.controls['title'].setValue('ab');
      expect(form.controls['title'].errors).toEqual({ minlength: { requiredLength: 3, actualLength: 2 } });
      form.controls['title'].setValue('abcdef');
      expect(form.controls['title'].errors).toEqual({ maxlength: { requiredLength: 5, actualLength: 6 } });
    });

    it('takes an emptied RICH_TEXT editor as empty for required, and counts its text for min/maxLength', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'body', kind: SchemaFieldKind.RICH_TEXT, required: true, minLength: 3, maxLength: 5 })]);
      const body = service.generateSchemaForm(schema, NO_SCHEMAS, true).controls['body'];

      body.setValue({ type: 'doc', content: [{ type: 'paragraph' }] });
      expect(body.errors).toEqual({ required: true });
      body.setValue({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }] });
      expect(body.errors).toEqual({ minlength: { requiredLength: 3, actualLength: 2 } });
      body.setValue({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello!' }] }] });
      expect(body.errors).toEqual({ maxlength: { requiredLength: 5, actualLength: 6 } });
      body.setValue({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hey' }] }] });
      expect(body.errors).toBeNull();
    });

    it('lets a RICH_TEXT field that is not required stay empty, whatever its minLength', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'body', kind: SchemaFieldKind.RICH_TEXT, minLength: 3 })]);
      const body = service.generateSchemaForm(schema, NO_SCHEMAS, true).controls['body'];

      body.setValue({ type: 'doc', content: [{ type: 'paragraph' }] });
      expect(body.errors).toBeNull();
    });

    it('applies min/max validators for number fields', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'count', kind: SchemaFieldKind.NUMBER, minValue: 1, maxValue: 10 })]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      form.controls['count'].setValue(0);
      expect(form.controls['count'].errors).toEqual({ min: { min: 1, actual: 0 } });
      form.controls['count'].setValue(11);
      expect(form.controls['count'].errors).toEqual({ max: { max: 10, actual: 11 } });
    });

    it('applies a limit of 0 for number fields (a minimum of 0 refuses negatives)', () => {
      const { service } = setup();
      const schema = rootSchema([
        field({ name: 'price', kind: SchemaFieldKind.NUMBER, minValue: 0 }),
        field({ name: 'debt', kind: SchemaFieldKind.NUMBER, maxValue: 0 }),
      ]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      form.controls['price'].setValue(-5);
      expect(form.controls['price'].errors).toEqual({ min: { min: 0, actual: -5 } });
      form.controls['debt'].setValue(3);
      expect(form.controls['debt'].errors).toEqual({ max: { max: 0, actual: 3 } });
    });

    it('disables non-translatable fields on non-default locales, and keeps translatable fields enabled', () => {
      const { service } = setup();
      const schema = rootSchema([
        field({ name: 'nonTranslatable', kind: SchemaFieldKind.TEXT, translatable: false }),
        field({ name: 'translatable', kind: SchemaFieldKind.TEXT, translatable: true }),
      ]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, false);
      expect(form.controls['nonTranslatable'].disabled).toBe(true);
      expect(form.controls['translatable'].disabled).toBe(false);
    });

    it('never disables fields on the default locale, translatable or not', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'nonTranslatable', kind: SchemaFieldKind.TEXT, translatable: false })]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      expect(form.controls['nonTranslatable'].disabled).toBe(false);
    });

    it('builds a nested FormGroup with kind/uri controls for LINK, REFERENCE and ASSET', () => {
      const { service } = setup();
      const schema = rootSchema([
        field({ name: 'link', kind: SchemaFieldKind.LINK }),
        field({ name: 'reference', kind: SchemaFieldKind.REFERENCE }),
        field({ name: 'asset', kind: SchemaFieldKind.ASSET }),
      ]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      expect(form.controls['link']).toBeInstanceOf(FormGroup);
      expect((form.controls['link'] as FormGroup).controls['kind'].value).toBe(SchemaFieldKind.LINK);
      expect((form.controls['reference'] as FormGroup).controls['kind'].value).toBe(SchemaFieldKind.REFERENCE);
      expect((form.controls['asset'] as FormGroup).controls['kind'].value).toBe(SchemaFieldKind.ASSET);
    });

    it('builds an empty FormArray for REFERENCES/ASSETS, requiring at least one item when required', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'references', kind: SchemaFieldKind.REFERENCES, required: true })]);
      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      const fa = form.controls['references'] as FormArray;
      expect(fa.length).toBe(0);
      expect(fa.errors).not.toBeNull();
      fa.push(service.referenceContentToForm({ kind: 'reference', uri: 'id-1' }));
      expect(fa.errors).toBeNull();
    });

    it('counts the values of an OPTIONS field as Save does: not the ones its enum no longer has', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'sizes', kind: SchemaFieldKind.OPTIONS, source: 'size', minValues: 2, maxValues: 2 })]);
      const size = { name: 'size', type: SchemaType.ENUM, values: ['s', 'm', 'l'].map(it => ({ name: it, value: it })) } as Schema;
      const sizes = service.generateSchemaForm(schema, new Map([[size.name, size]]), true).controls['sizes'];
      const errorsOf = (...values: string[]) => {
        sizes.setValue(values);
        return sizes.errors;
      };

      expect(errorsOf()).toBeNull();
      expect(errorsOf('s', 'm', 'gone')).toBeNull();
      expect(errorsOf('s', 'gone')).toEqual({ minEntries: { min: 2, actual: 1 } });
      expect(errorsOf('s', 'm', 'l')).toEqual({ maxEntries: { max: 2, actual: 3 } });
    });
  });

  describe('validateContent', () => {
    it('reports no errors when all required fields are present', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, required: true })]);
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello' };
      expect(service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id)).toEqual([]);
    });

    it('takes an untouched BOOLEAN as false in the default locale: required passes, and reset() keeps false', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'flag', kind: SchemaFieldKind.BOOLEAN, required: true })]);
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      expect(service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id)).toEqual([]);

      const form = service.generateSchemaForm(schema, NO_SCHEMAS, true);
      form.reset();
      expect(form.controls['flag'].value).toBe(false);

      const translated = service.generateSchemaForm(
        rootSchema([field({ name: 'flag', kind: SchemaFieldKind.BOOLEAN, translatable: true })]),
        NO_SCHEMAS,
        false,
      );
      expect(translated.controls['flag'].value).toBeUndefined();
    });

    it('reports an error for a missing required field', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, required: true, displayName: 'Title' })]);
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      const errors = service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ contentId: '1', fieldName: 'title', fieldDisplayName: 'Title' });
    });

    it('reports a required error for an empty required REFERENCES array', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'refs', kind: SchemaFieldKind.REFERENCES, required: true })]);
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      const errors = service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id);
      expect(errors).toEqual([
        expect.objectContaining({ fieldName: 'refs', errors: { required: true, minlength: { requiredLength: 1, actualLength: 0 } } }),
      ]);
    });

    it('lets a translatable, required ASSETS field stay empty in another locale', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'gallery', kind: SchemaFieldKind.ASSETS, required: true, translatable: true })]);
      const data: ContentData = { _id: 'c1', _schema: 'root-1', gallery: [{ kind: SchemaFieldKind.ASSET, uri: 'a1' }] };

      expect(service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id)).toEqual([]);
      expect(service.validateContent(data, [schema], 'de')).toEqual([]);
      expect(service.validateContent({ _id: 'c1', _schema: 'root-1' }, [schema], CONTENT_DEFAULT_LOCALE.id)).toHaveLength(1);
    });

    it('reports a required error for a required SCHEMAS field without blocks, in the default locale only', () => {
      const { service } = setup();
      const schema = rootSchema([field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['child-1'], required: true })]);
      const childSchema = nodeSchema([], 'child-1');
      for (const body of [undefined, []]) {
        const data: ContentData = { _id: '1', _schema: 'root-1', ...(body ? { body } : {}) };
        expect(service.validateContent(data, [schema, childSchema], CONTENT_DEFAULT_LOCALE.id)).toEqual([
          expect.objectContaining({ contentId: '1', fieldName: 'body', errors: { required: true } }),
        ]);
        expect(service.validateContent(data, [schema, childSchema], 'de')).toEqual([]);
      }
      const filled: ContentData = { _id: '1', _schema: 'root-1', body: [{ _id: '2', _schema: 'child-1' }] };
      expect(service.validateContent(filled, [schema, childSchema], CONTENT_DEFAULT_LOCALE.id)).toEqual([]);
    });

    describe('limits of lists and dates', () => {
      const ref = (kind: string, uri: string) => ({ kind, uri });
      const broken = (fields: SchemaField[], data: object, locale = CONTENT_DEFAULT_LOCALE.id, others: Schema[] = [], targets = {}) =>
        setup()
          .service.validateContent(
            { _id: '1', _schema: 'root-1', ...data } as ContentData,
            [rootSchema(fields), ...others],
            locale,
            targets,
          )
          .map(it => [it.fieldName, it.errors]);

      it.each([SchemaFieldKind.REFERENCES, SchemaFieldKind.ASSETS])('counts the entries of a %s field, none of an empty one', kind => {
        const list = field({ name: 'list', kind, minValues: 2, maxValues: 3 });
        const entry = (uri: string) => ref(kind === SchemaFieldKind.ASSETS ? 'asset' : 'reference', uri);
        const of = (...uris: string[]) => broken([list], { list: uris.map(entry) });

        expect(of()).toEqual([]);
        expect(broken([list], {})).toEqual([]);
        expect(of('a')).toEqual([['list', { minEntries: { min: 2, actual: 1 } }]]);
        expect(of('a', 'b', 'c')).toEqual([]);
        expect(of('a', 'b', 'c', 'd')).toEqual([['list', { maxEntries: { max: 3, actual: 4 } }]]);
        expect(broken([{ ...list, required: true } as SchemaField], { list: [] })).toEqual([
          ['list', expect.objectContaining({ required: true })],
        ]);
      });

      it('does not count an entry whose target was deleted', () => {
        const list = field({ name: 'list', kind: SchemaFieldKind.REFERENCES, minValues: 2, maxValues: 2 });
        const data = { list: ['a', 'b', 'gone'].map(it => ref('reference', it)) };
        const targets = { documentExists: (id: string) => id !== 'gone' };

        expect(broken([list], data)).toEqual([['list', { maxEntries: { max: 2, actual: 3 } }]]);
        expect(broken([list], data, CONTENT_DEFAULT_LOCALE.id, [], targets)).toEqual([]);
      });

      it('counts the blocks of a SCHEMAS field in the default locale, only those it lists, and asks for no more of a deprecated one', () => {
        const body = { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'], minValues: 2 };
        const blocks = (...names: string[]) => ({ body: names.map((it, i) => ({ _id: `${i}`, _schema: it })) });
        const nodes = [nodeSchema([], 'card'), nodeSchema([], 'other')];
        const of = (over: object, data: object, locale?: string) => broken([field({ ...body, ...over })], data, locale, nodes);

        expect(of({}, blocks('card', 'other'))).toEqual([['body', { minEntries: { min: 2, actual: 1 } }]]);
        expect(of({}, blocks('card', 'card'))).toEqual([]);
        expect(of({}, blocks('card'), 'de')).toEqual([]);
        expect(of({ deprecated: true }, blocks('card'))).toEqual([]);
      });

      it('checks the own value of another locale, of a translatable field only', () => {
        const images = { kind: SchemaFieldKind.ASSETS, maxValues: 1 } as const;
        const two = ['a', 'b'].map(it => ref('asset', it));
        const fields = [field({ name: 'own', ...images, translatable: true }), field({ name: 'shared', ...images })];

        expect(broken(fields, { own: [], own_i18n_de: two, shared: two }, 'de')).toEqual([['own', { maxEntries: { max: 1, actual: 2 } }]]);
        expect(broken(fields, { own: two }, 'de')).toEqual([]);
      });

      it('checks dates, both limits allowed, and no empty value', () => {
        const day = field({ name: 'day', kind: SchemaFieldKind.DATE, minDate: '2026-01-01', maxDate: '2026-12-31' });
        const from = field({ name: 'from', kind: SchemaFieldKind.DATETIME, maxDate: '2026-05-05T18:00' });

        expect(broken([day, from], { day: '2026-01-01', from: '2026-05-05T18:00' })).toEqual([]);
        expect(broken([day, from], {})).toEqual([]);
        expect(broken([day, from], { day: '2025-12-31', from: '2026-05-05T18:01' })).toEqual([
          ['day', { minDate: { min: '2026-01-01' } }],
          ['from', { maxDate: { max: '2026-05-05T18:00' } }],
        ]);
      });
    });

    it('validates the blocks of a SCHEMAS field', () => {
      const { service } = setup();
      const root = rootSchema([field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] } as never)]);
      const card = {
        id: 'card',
        name: 'card',
        type: SchemaType.NODE,
        fields: [field({ name: 'title', kind: SchemaFieldKind.TEXT, required: true })],
      } as SchemaComponent;
      const data = { _id: '1', _schema: 'root-1', body: [{ _id: 'b1', _schema: 'card' }] } as unknown as ContentData;
      const errors = service.validateContent(data, [root, card], CONTENT_DEFAULT_LOCALE.id);
      expect(errors.map(it => [it.contentId, it.fieldName])).toEqual([['b1', 'title']]);
    });

    it('validates recursively into nested SCHEMA content', () => {
      const { service } = setup();
      const childSchema = nodeSchema([field({ name: 'label', kind: SchemaFieldKind.TEXT, required: true })], 'child-1');
      const parentSchema = rootSchema([field({ name: 'child', kind: SchemaFieldKind.SCHEMA, schemas: ['child-1'] } as never)], 'root-1');
      const data: ContentData = { _id: '1', _schema: 'root-1', child: { _id: '2', _schema: 'child-1' } };
      const errors = service.validateContent(data, [parentSchema, childSchema], CONTENT_DEFAULT_LOCALE.id);
      expect(errors).toEqual([expect.objectContaining({ contentId: '2', fieldName: 'label' })]);
    });

    describe('values that point to something deleted', () => {
      const targets = { documentExists: (id: string) => id === 'doc-1', assetExists: (id: string) => id === 'file-1' };
      const fieldsOf = (errors: { fieldName: string; errors: unknown }[]) => errors.map(it => [it.fieldName, it.errors]);

      it('count as no value for a required field', () => {
        const { service } = setup();
        const schema = rootSchema([
          field({ name: 'ref', kind: SchemaFieldKind.REFERENCE, required: true }),
          field({ name: 'refs', kind: SchemaFieldKind.REFERENCES, required: true }),
          field({ name: 'image', kind: SchemaFieldKind.ASSET, required: true }),
          field({ name: 'images', kind: SchemaFieldKind.ASSETS, required: true }),
          field({ name: 'cta', kind: SchemaFieldKind.LINK, required: true }),
          field({ name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', required: true } as never),
          field({ name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['hero'], required: true } as never),
          field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['hero'], required: true } as never),
        ]);
        const colors = { id: 'colors', name: 'colors', type: SchemaType.ENUM, values: [{ name: 'Red', value: 'red' }] } as never;
        const data = {
          _id: '1',
          _schema: 'root-1',
          ref: { kind: 'reference', uri: 'gone' },
          refs: [{ kind: 'reference', uri: 'gone' }],
          image: { kind: 'asset', uri: 'gone' },
          images: [{ kind: 'asset', uri: 'gone' }],
          cta: { kind: 'link', type: 'content', target: '_self', uri: 'gone' },
          color: 'green',
          hero: { _id: 'h', _schema: 'banner' },
          body: [{ _id: 'b', _schema: 'card' }],
        } as unknown as ContentData;
        const card = nodeSchema([], 'card');
        const hero = nodeSchema([], 'hero');

        const errors = service.validateContent(data, [schema, colors, card, hero], CONTENT_DEFAULT_LOCALE.id, targets);

        expect(
          fieldsOf(errors)
            .map(it => it[0])
            .sort(),
        ).toEqual(['body', 'color', 'cta', 'hero', 'image', 'images', 'ref', 'refs']);
      });

      it('do not block a list that still holds something, or an optional field', () => {
        const { service } = setup();
        const schema = rootSchema([
          field({ name: 'refs', kind: SchemaFieldKind.REFERENCES, required: true }),
          field({ name: 'ref', kind: SchemaFieldKind.REFERENCE }),
        ]);
        const data = {
          _id: '1',
          _schema: 'root-1',
          refs: [
            { kind: 'reference', uri: 'gone' },
            { kind: 'reference', uri: 'doc-1' },
          ],
          ref: { kind: 'reference', uri: 'gone' },
        } as unknown as ContentData;

        expect(service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id, targets)).toEqual([]);
      });

      it('do not count as deleted while the documents and files have not arrived', () => {
        const { service } = setup();
        const schema = rootSchema([field({ name: 'ref', kind: SchemaFieldKind.REFERENCE, required: true })]);
        const data = { _id: '1', _schema: 'root-1', ref: { kind: 'reference', uri: 'gone' } } as unknown as ContentData;

        expect(service.validateContent(data, [schema], CONTENT_DEFAULT_LOCALE.id)).toEqual([]);
      });

      it('leave the blocks of a deleted or unlisted schema unvalidated', () => {
        const { service } = setup();
        const schema = rootSchema([field({ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['hero'] } as never)]);
        const card = nodeSchema([field({ name: 'title', kind: SchemaFieldKind.TEXT, required: true })], 'card');
        const data = { _id: '1', _schema: 'root-1', body: [{ _id: 'b', _schema: 'card' }] } as unknown as ContentData;

        expect(service.validateContent(data, [schema, card], CONTENT_DEFAULT_LOCALE.id, targets)).toEqual([]);
      });
    });
  });

  describe('assetContentToForm', () => {
    it('builds a FormGroup mirroring the asset uri/kind', () => {
      const { service } = setup();
      const form = service.assetContentToForm({ kind: 'asset', uri: 'asset-1' });
      expect(form.value).toEqual({ uri: 'asset-1', kind: 'asset' });
    });
  });

  describe('referenceContentToForm', () => {
    it('builds a FormGroup mirroring the reference uri/kind', () => {
      const { service } = setup();
      const form = service.referenceContentToForm({ kind: 'reference', uri: 'ref-1' });
      expect(form.value).toEqual({ uri: 'ref-1', kind: 'reference' });
    });
  });
});
