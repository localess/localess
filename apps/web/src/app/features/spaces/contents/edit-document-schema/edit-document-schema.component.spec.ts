import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import {
  CONTENT_DEFAULT_LOCALE,
  ContentData,
  Locale,
  Schema,
  SchemaComponent,
  SchemaField,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpaceStore } from '@core/stores/space.store';

import { EditDocumentSchemaComponent } from './edit-document-schema.component';

function schema(fields: SchemaComponent['fields'], id = 'root-1'): SchemaComponent {
  return { id, name: id, type: SchemaType.ROOT, fields } as SchemaComponent;
}

function setup(config: { schemas?: Schema[]; data?: ContentData; locale?: Locale; readOnly?: boolean } = {}) {
  TestBed.configureTestingModule({
    providers: [
      // TranslateService and LocaleService talk HTTP; nothing here sends a request.
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: Router, useValue: {} },
      // The pickers read the documents and files of the space from it; on a non-default locale the translate menu
      // renders, and its hasRole pipe reads the role.
      {
        provide: SpaceStore,
        useValue: {
          role: signal('admin'),
          contentsLoaded: signal(true),
          contentById: signal(new Map()),
          contentFolders: signal([]),
          assetFilesLoaded: signal(true),
          assetFileById: signal(new Map()),
          loadAssetFiles: () => undefined,
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(EditDocumentSchemaComponent);
  const component = fixture.componentInstance;
  fixture.componentRef.setInput('schemas', config.schemas ?? []);
  fixture.componentRef.setInput('selectedLocale', config.locale ?? CONTENT_DEFAULT_LOCALE);
  fixture.componentRef.setInput('availableLocales', [CONTENT_DEFAULT_LOCALE]);
  fixture.componentRef.setInput('data', config.data ?? { _id: '1', _schema: 'root-1' });
  fixture.componentRef.setInput('readOnly', config.readOnly ?? false);
  TestBed.tick(); // flushes the constructor effect that generates the form — does not render the template
  return { fixture, component };
}

describe('EditDocumentSchemaComponent', () => {
  describe('form generation on creation', () => {
    it('finds the root schema matching data().schema and builds a control per field', () => {
      const rootSchema = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never]);
      const { component } = setup({ schemas: [rootSchema], data: { _id: '1', _schema: 'root-1' } });

      expect(component.rootSchema()).toBe(rootSchema);
      expect(component.form.contains('title')).toBe(true);
    });

    it('finds the root schema by its name, which is what _schema holds, not by its row id', () => {
      const rootSchema = {
        id: '0190a3b4-0000-7000-8000-000000000001',
        name: 'page',
        type: SchemaType.ROOT,
        fields: [{ name: 'title', kind: SchemaFieldKind.TEXT } as never],
      } as unknown as SchemaComponent;
      const { component } = setup({ schemas: [rootSchema], data: { _id: '1', _schema: 'page', title: 'Hello' } });

      expect(component.rootSchema()).toBe(rootSchema);
      expect(component.form.controls['title'].value).toBe('Hello');
    });

    it('patches the form from data() field values after generating it', () => {
      const rootSchema = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never]);
      const { component } = setup({ schemas: [rootSchema], data: { _id: '1', _schema: 'root-1', title: 'Hello' } });

      expect(component.form.controls['title'].value).toBe('Hello');
    });

    it('rootSchema() returns undefined instead of throwing when data() is undefined', () => {
      const rootSchema = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never]);
      const { component, fixture } = setup({ schemas: [rootSchema], data: { _id: '1', _schema: 'root-1' } });

      fixture.componentRef.setInput('data', undefined);

      expect(() => component.rootSchema()).not.toThrow();
      expect(component.rootSchema()).toBeUndefined();
    });
  });

  describe('data/locale reactivity — data reference swap (parent-drilldown scenario)', () => {
    it('regenerates the form when the parent swaps in a different document (_id changes)', () => {
      const childSchema = schema([{ name: 'label', kind: SchemaFieldKind.TEXT } as never], 'child-1');
      const rootSchema1 = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never], 'root-1');
      const { component, fixture } = setup({
        schemas: [rootSchema1, childSchema],
        data: { _id: '1', _schema: 'root-1', title: 'Hello' },
      });
      expect(component.form.contains('title')).toBe(true);
      expect(component.form.contains('label')).toBe(false);

      const newData: ContentData = { _id: '2', _schema: 'child-1', label: 'Nested' };
      fixture.componentRef.setInput('data', newData);
      TestBed.tick();

      expect(component.rootSchema()).toBe(childSchema);
      expect(component.form.contains('label')).toBe(true);
      expect(component.form.contains('title')).toBe(false);
      expect(component.form.controls['label'].value).toBe('Nested');
    });

    it('does not regenerate the form when data changes but _id stays the same', () => {
      const rootSchema1 = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never], 'root-1');
      const { component, fixture } = setup({
        schemas: [rootSchema1],
        data: { _id: '1', _schema: 'root-1', title: 'Hello' },
      });
      expect(component.form.contains('title')).toBe(true);
      const formBeforeChange = component.form;

      const newData: ContentData = { _id: '1', _schema: 'root-1', title: 'Updated' };
      fixture.componentRef.setInput('data', newData);
      TestBed.tick();

      expect(component.form).toBe(formBeforeChange);
      expect(component.rootSchema()).toBe(rootSchema1);
    });

    it('regenerates the form when the selected locale changes, even if the document stays the same', () => {
      const rootSchema1 = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never], 'root-1');
      const { component, fixture } = setup({
        schemas: [rootSchema1],
        data: { _id: '1', _schema: 'root-1', title: 'Hello' },
      });
      const formBeforeChange = component.form;

      fixture.componentRef.setInput('selectedLocale', { id: 'fr', name: 'French' });
      TestBed.tick();

      expect(component.form).not.toBe(formBeforeChange);
      // 'title' isn't translatable, so on a non-default locale its control exists but is disabled —
      // contains() would report false for a disabled control, so check presence directly.
      expect(component.form.controls['title']).toBeDefined();
      expect(component.form.controls['title'].disabled).toBe(true);
    });
  });

  describe('addSchemaOne / removeSchemaOne', () => {
    it('addSchemaOne sets a new nested content reference on data() and emits structureChange', () => {
      const { component, fixture } = setup();
      const events: string[] = [];
      component.structureChange.subscribe(e => events.push(e));
      const targetSchema = schema([], 'child-1');

      component.addSchemaOne({ name: 'child', kind: SchemaFieldKind.SCHEMA } as never, targetSchema);

      expect(component.data()['child']).toMatchObject({ _schema: 'child-1' });
      expect(events).toEqual(['addSchemaOne child child-1']);
      expect(fixture.componentInstance.data()).toBe(component.data());
    });

    it('removeSchemaOne deletes the nested content and emits structureChange', () => {
      const { component } = setup({ data: { _id: '1', _schema: 'root-1', child: { _id: '2', _schema: 'child-1' } } });
      const events: string[] = [];
      component.structureChange.subscribe(e => events.push(e));

      component.removeSchemaOne({ name: 'child', kind: SchemaFieldKind.SCHEMA } as never);

      expect(component.data()['child']).toBeUndefined();
      expect(events).toEqual(['removeSchemaOne child']);
    });
  });

  describe('addSchemaMany / removeSchemaMany / duplicateSchemaMany', () => {
    it('addSchemaMany appends to an existing array field', () => {
      const { component } = setup({
        data: { _id: '1', _schema: 'root-1', children: [{ _id: 'a', _schema: 'child-1' }] },
      });
      component.addSchemaMany({ name: 'children', kind: SchemaFieldKind.SCHEMAS } as never, schema([], 'child-1'));
      expect(component.data()['children']).toHaveLength(2);
    });

    it('addSchemaMany creates the array when the field is empty, and inserts at index when given', () => {
      const { component } = setup();
      component.addSchemaMany({ name: 'children', kind: SchemaFieldKind.SCHEMAS } as never, schema([], 'child-1'));
      expect(component.data()['children']).toHaveLength(1);

      component.addSchemaMany({ name: 'children', kind: SchemaFieldKind.SCHEMAS } as never, schema([], 'child-2'), 0);
      expect((component.data()['children'] as ContentData[])[0]._schema).toBe('child-2');
      expect(component.data()['children']).toHaveLength(2);
    });

    it('removeSchemaMany removes the matching item and deletes the field once empty', () => {
      const { component } = setup({
        data: { _id: '1', _schema: 'root-1', children: [{ _id: 'a', _schema: 'child-1' }] },
      });
      component.removeSchemaMany({ name: 'children', kind: SchemaFieldKind.SCHEMAS } as never, 'a');
      expect(component.data()['children']).toBeUndefined();
    });

    it('duplicateSchemaMany inserts a clone right after the source item with a new _id', () => {
      const data = [{ _id: 'a', _schema: 'child-1', label: 'Original' }];
      const { component } = setup({ data: { _id: '1', _schema: 'root-1', children: data } });
      component.duplicateSchemaMany({ name: 'children', kind: SchemaFieldKind.SCHEMAS } as never, data[0], 0);
      expect(data).toHaveLength(2);
      expect(data[1]).toMatchObject({ _schema: 'child-1', label: 'Original' });
      expect(data[1]._id).not.toBe('a');
    });
  });

  describe('blocks of a schema the field no longer lists, or that was deleted', () => {
    const card = { id: 'card', name: 'card', displayName: 'Card', type: SchemaType.NODE, fields: [] } as unknown as SchemaComponent;
    const hero = { id: 'hero', name: 'hero', displayName: 'Hero', type: SchemaType.NODE, fields: [] } as unknown as SchemaComponent;
    const root = schema([{ name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['hero'] } as never]);
    const data: ContentData = {
      _id: '1',
      _schema: 'root-1',
      body: [
        { _id: 'a', _schema: 'hero' },
        { _id: 'b', _schema: 'card' },
        { _id: 'c', _schema: 'banner' },
      ],
    };

    it('keeps every block in its row, and flags the unlisted and the deleted ones', () => {
      const { fixture, component } = setup({ schemas: [root, hero, card], data });
      fixture.detectChanges();
      const rows = [...(fixture.nativeElement as HTMLElement).querySelectorAll('[role="listitem"]')].map(it =>
        (it.textContent ?? '').replace(/\s+/g, ' '),
      );

      expect(rows).toHaveLength(3);
      expect(rows[0]).not.toContain('No longer allowed');
      expect(rows[1]).toContain('No longer allowed in this field');
      expect(rows[2]).toContain("Block of a deleted schema 'banner'");
      const field = (root.fields ?? [])[0] as SchemaField;
      expect(component.isUnlistedBlock(field, (data['body'] as ContentData[])[1])).toBe(true);
      expect(component.isUnlistedBlock(field, (data['body'] as ContentData[])[2])).toBe(false);
    });
  });

  describe('filterSchema', () => {
    it('resolves node schemas by id and sorts by displayName, falling back to id', () => {
      const nodeB = { id: 'b', name: 'b', type: SchemaType.NODE, displayName: 'Bravo' } as SchemaComponent;
      const nodeA = { id: 'a', name: 'a', type: SchemaType.NODE, displayName: 'Alpha' } as SchemaComponent;
      const nodeC = { id: 'c', name: 'c', type: SchemaType.NODE } as SchemaComponent;
      const { component } = setup({ schemas: [nodeB, nodeA, nodeC] });

      expect(component.filterSchema(['b', 'a', 'c']).map(s => s.id)).toEqual(['a', 'b', 'c']);
    });

    it('drops ids that do not resolve to a node schema', () => {
      const nodeA = { id: 'a', name: 'a', type: SchemaType.NODE, displayName: 'Alpha' } as SchemaComponent;
      const { component } = setup({ schemas: [nodeA] });
      expect(component.filterSchema(['a', 'missing'])).toEqual([nodeA]);
    });
  });

  /**
   * The write half of the locale storage rule: what the author types has to land under the right
   * key. The default locale writes the bare field name, every other locale writes
   * `{field}_i18n_{locale}` and must leave the default value alone.
   *
   * See docs/concepts.md "How localised values are stored".
   */
  describe('writing form values back to data', () => {
    const translatable = schema([{ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true } as never]);

    function typeAndFlush(component: EditDocumentSchemaComponent, value: string) {
      component.form.controls['title'].setValue(value);
      vi.advanceTimersByTime(600);
    }

    it('writes to the bare field name on the default locale', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello' };
      const { component } = setup({ schemas: [translatable], data, locale: CONTENT_DEFAULT_LOCALE });

      typeAndFlush(component, 'Changed');

      expect(data['title']).toBe('Changed');
      expect(data['title_i18n_default']).toBeUndefined();
      vi.useRealTimers();
    });

    it('writes to the suffixed key on another locale, leaving the default untouched', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello' };
      const { component } = setup({ schemas: [translatable], data, locale: { id: 'de', name: 'German' } });

      typeAndFlush(component, 'Hallo');

      expect(data['title_i18n_de']).toBe('Hallo');
      expect(data['title']).toBe('Hello');
      vi.useRealTimers();
    });

    // Reference and asset pickers keep their controls enabled on every locale so the shared value
    // stays visible; the write-back is what keeps another locale from overwriting it. Called directly:
    // a REFERENCE value makes the picker load the document from the API, which isn't under test here.
    function writeBack(component: EditDocumentSchemaComponent, root: SchemaComponent, value: Record<string, unknown>) {
      (component as unknown as { writeFormValue(root: SchemaComponent, value: Record<string, unknown>): void }).writeFormValue(root, value);
    }

    it('never writes a non-translatable REFERENCE back from another locale', () => {
      const shared = { kind: 'reference' as const, uri: 'doc-en' };
      const data: ContentData = { _id: '1', _schema: 'root-1', author: shared };
      const references = schema([{ name: 'author', kind: SchemaFieldKind.REFERENCE } as never]);
      const { component } = setup({ schemas: [], data, locale: { id: 'de', name: 'German' } });

      writeBack(component, references, { author: { kind: SchemaFieldKind.REFERENCE, uri: 'doc-de' } });

      expect(data['author']).toEqual(shared);
      expect(data['author_i18n_de']).toBeUndefined();
    });

    it('treats a leftover translatable flag on a REFERENCE as not translatable', () => {
      const shared = { kind: 'reference' as const, uri: 'doc-en' };
      const data: ContentData = { _id: '1', _schema: 'root-1', author: shared };
      const leftover = schema([{ name: 'author', kind: SchemaFieldKind.REFERENCE, translatable: true } as never]);
      const { component } = setup({ schemas: [], data, locale: { id: 'de', name: 'German' } });

      writeBack(component, leftover, { author: { kind: SchemaFieldKind.REFERENCE, uri: 'doc-de' } });

      expect(data['author_i18n_de']).toBeUndefined();
      expect(data['author']).toEqual(shared);
      expect(component.isLocked(leftover.fields![0])).toBe(true);
    });

    it('still writes a translatable ASSET to the suffixed key on another locale', () => {
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      const assets = schema([{ name: 'image', kind: SchemaFieldKind.ASSET, translatable: true } as never]);
      const { component } = setup({ schemas: [], data, locale: { id: 'de', name: 'German' } });
      const german = { kind: SchemaFieldKind.ASSET, uri: 'asset-de' };

      writeBack(component, assets, { image: german });

      expect(data['image_i18n_de']).toEqual(german);
      expect(data['image']).toBeUndefined();
    });

    it('stores an emptied RICH_TEXT editor as no value, so another locale falls back to the default', () => {
      const body = schema([{ name: 'body', kind: SchemaFieldKind.RICH_TEXT, translatable: true } as never]);
      const german = {
        _id: '1',
        _schema: 'root-1',
        body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] },
        body_i18n_de: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hallo' }] }] },
      } as unknown as ContentData;
      const inGerman = setup({ schemas: [], data: german, locale: { id: 'de', name: 'German' } }).component;

      writeBack(inGerman, body, { body: { type: 'doc', content: [{ type: 'paragraph' }] } });

      expect(german['body_i18n_de']).toBeUndefined();
      expect(german['body']).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] });
    });

    it('stores an emptied RICH_TEXT editor as no value in the default locale', () => {
      TestBed.resetTestingModule();
      const body = schema([{ name: 'body', kind: SchemaFieldKind.RICH_TEXT } as never]);
      const data = {
        _id: '1',
        _schema: 'root-1',
        body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] },
      } as unknown as ContentData;
      const { component } = setup({ schemas: [], data });

      writeBack(component, body, { body: { type: 'doc', content: [{ type: 'paragraph' }] } });

      expect(data['body']).toBeUndefined();
    });

    it('locks shared fields only outside the default locale', () => {
      const field = { name: 'image', kind: SchemaFieldKind.ASSET } as never;
      const translatableAsset = { name: 'image', kind: SchemaFieldKind.ASSET, translatable: true } as never;

      expect(setup({ locale: CONTENT_DEFAULT_LOCALE }).component.isLocked(field)).toBe(false);
      TestBed.resetTestingModule();
      const { component } = setup({ locale: { id: 'de', name: 'German' } });
      expect(component.isLocked(field)).toBe(true);
      expect(component.isLocked(translatableAsset)).toBe(false);
    });

    // Clearing a translation removes the key rather than storing an empty string, so serving falls
    // back to the default locale again.
    it('removes the suffixed key when the translation is cleared', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello', title_i18n_de: 'Hallo' };
      const { component } = setup({ schemas: [translatable], data, locale: { id: 'de', name: 'German' } });

      typeAndFlush(component, '');

      expect(data['title_i18n_de']).toBeUndefined();
      expect(data['title']).toBe('Hello');
      vi.useRealTimers();
    });
  });

  describe('form changes', () => {
    const titleSchema = schema([{ name: 'title', kind: SchemaFieldKind.TEXT } as never], 'root-1');
    const labelSchema = schema([{ name: 'label', kind: SchemaFieldKind.TEXT } as never], 'child-1');

    function setupWithEvents(data: ContentData = { _id: '1', _schema: 'root-1', title: 'Hello' }) {
      vi.useFakeTimers();
      const result = setup({ schemas: [titleSchema, labelSchema], data });
      const events: string[] = [];
      result.component.formChange.subscribe(e => events.push(e));
      return { ...result, data, events };
    }

    afterEach(() => vi.useRealTimers());

    // Save and publish read data() directly, so an edit must not wait for the preview throttle.
    it('writes an edit to data() immediately', () => {
      const { component, data } = setupWithEvents();

      component.form.controls['title'].setValue('Changed');

      expect(data['title']).toBe('Changed');
    });

    it('emits formChange once per burst of edits, with the latest value', () => {
      const { component, events } = setupWithEvents();

      component.form.controls['title'].setValue('A');
      component.form.controls['title'].setValue('AB');
      component.form.controls['title'].setValue('ABC');
      expect(events).toEqual([]);

      vi.advanceTimersByTime(200);
      expect(events.map(e => JSON.parse(e).title)).toEqual(['ABC']);

      vi.advanceTimersByTime(1000);
      expect(events).toHaveLength(1);
    });

    it('keeps emitting while the user types without pausing', () => {
      const { component, events } = setupWithEvents();

      for (let i = 1; i <= 10; i++) {
        component.form.controls['title'].setValue('x'.repeat(i));
        vi.advanceTimersByTime(100);
      }

      expect(events.length).toBeGreaterThanOrEqual(4);
      vi.advanceTimersByTime(200);
      expect(JSON.parse(events.at(-1)!).title).toBe('x'.repeat(10));
    });

    it('does not emit when the form is loaded or regenerated', () => {
      const { fixture, events } = setupWithEvents();

      fixture.componentRef.setInput('selectedLocale', { id: 'fr', name: 'French' });
      TestBed.tick();
      fixture.componentRef.setInput('data', { _id: '2', _schema: 'child-1', label: 'Nested' });
      TestBed.tick();
      vi.advanceTimersByTime(1000);

      expect(events).toEqual([]);
    });

    it('delivers a held-back edit when switching documents, and the old form no longer writes', () => {
      const { component, fixture, data, events } = setupWithEvents();
      const oldForm = component.form;
      oldForm.controls['title'].setValue('Changed');

      const child: ContentData = { _id: '2', _schema: 'child-1', label: 'Nested' };
      fixture.componentRef.setInput('data', child);
      TestBed.tick();

      expect(events.map(e => JSON.parse(e).title)).toEqual(['Changed']);
      expect(data['title']).toBe('Changed');

      oldForm.controls['title'].setValue('Stale');
      vi.advanceTimersByTime(1000);

      expect(child['title']).toBeUndefined();
      expect(data['title']).toBe('Changed');
      expect(events).toHaveLength(1);
    });
  });

  describe('field labels and counters', () => {
    const title = {
      name: 'title',
      kind: SchemaFieldKind.TEXT,
      displayName: 'Title',
      required: true,
      translatable: true,
      maxLength: 50,
    } as never;

    it('marks a required field and counts the characters left of an empty one in the default locale', () => {
      const { fixture } = setup({ schemas: [schema([title])] });
      fixture.detectChanges();
      const text = ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');

      expect(text).toContain('Title *(required)');
      expect(text).toContain('50 characters left');
    });

    it('does not mark it in another locale, where it may stay empty and fall back', () => {
      const { fixture } = setup({ schemas: [schema([title])], locale: { id: 'fr', name: 'French' } });
      fixture.detectChanges();

      expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('(required)');
    });
  });

  describe('COLOR field', () => {
    const color = schema([{ name: 'accent', kind: SchemaFieldKind.COLOR, translatable: true } as never]);
    const textOf = (fixture: { nativeElement: HTMLElement }) => (fixture.nativeElement.textContent ?? '').replace(/\s+/g, ' ');

    it('says Not set instead of showing black when the field has no color', () => {
      const { fixture } = setup({ schemas: [color] });
      fixture.detectChanges();

      expect(textOf(fixture)).toContain('Not set');
      expect((fixture.nativeElement as HTMLElement).querySelector('button[aria-label="Clear the color"]')).toBeNull();
    });

    it('shows the color with a clear button, which removes it from the data', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', accent: '#ff0000' };
      const { fixture } = setup({ schemas: [color], data });
      fixture.detectChanges();
      expect(textOf(fixture)).toContain('#ff0000');

      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Clear the color"]')!.click();
      vi.advanceTimersByTime(600);

      expect(data['accent']).toBeUndefined();
      vi.useRealTimers();
    });

    it("shows the default locale's color in another locale until it has its own", () => {
      const data: ContentData = { _id: '1', _schema: 'root-1', accent: '#00ff00' };
      const { fixture } = setup({ schemas: [color], data, locale: { id: 'fr', name: 'French' } });
      fixture.detectChanges();

      expect(textOf(fixture)).toContain('#00ff00 (default)');
    });
  });

  describe('DATE field', () => {
    const date = schema([{ name: 'day', kind: SchemaFieldKind.DATE, translatable: true } as never]);
    const textOf = (fixture: { nativeElement: HTMLElement }) => (fixture.nativeElement.textContent ?? '').replace(/\s+/g, ' ');

    it('stores a cleared date as no value, never an empty string', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', day: '2026-05-05' };
      const { fixture, component } = setup({ schemas: [date], data });
      fixture.detectChanges();

      component.form.controls['day'].setValue('');
      vi.advanceTimersByTime(600);

      expect('day' in data).toBe(false);
      vi.useRealTimers();
    });

    it("shows the default locale's date in another locale until it has its own", () => {
      const data: ContentData = { _id: '1', _schema: 'root-1', day: '2026-05-05' };
      const { fixture } = setup({ schemas: [date], data, locale: { id: 'fr', name: 'French' } });
      fixture.detectChanges();
      expect(textOf(fixture)).toContain('2026-05-05 (default)');
    });

    it('drops the default hint once the locale has its own date', () => {
      const data: ContentData = { _id: '1', _schema: 'root-1', day: '2026-05-05', day_i18n_fr: '2026-06-06' };
      const { fixture } = setup({ schemas: [date], data, locale: { id: 'fr', name: 'French' } });
      fixture.detectChanges();

      expect(textOf(fixture)).not.toContain('(default)');
    });
  });

  describe('BOOLEAN field', () => {
    const flag = schema([{ name: 'flag', kind: SchemaFieldKind.BOOLEAN, translatable: true } as never]);
    const textOf = (fixture: { nativeElement: HTMLElement }) => (fixture.nativeElement.textContent ?? '').replace(/\s+/g, ' ');
    const french = { id: 'fr', name: 'French' };

    it('says what another locale falls back to while it has no value of its own', () => {
      const { fixture } = setup({ schemas: [flag], data: { _id: '1', _schema: 'root-1', flag: true }, locale: french });
      fixture.detectChanges();

      expect(textOf(fixture)).toContain('Default: on');
      expect(textOf(fixture)).not.toContain('Use default');
    });

    it("goes back to the default locale's value with Use default", () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', flag: true, flag_i18n_fr: false };
      const { fixture } = setup({ schemas: [flag], data, locale: french });
      fixture.detectChanges();
      const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(it =>
        it.textContent?.includes('Use default'),
      );

      button!.click();
      vi.advanceTimersByTime(600);
      fixture.detectChanges();

      expect('flag_i18n_fr' in data).toBe(false);
      expect(textOf(fixture)).toContain('Default: on');
      vi.useRealTimers();
    });

    it('shows nothing of the kind in the default locale', () => {
      const { fixture } = setup({ schemas: [flag], data: { _id: '1', _schema: 'root-1' } });
      fixture.detectChanges();

      expect(textOf(fixture)).not.toContain('Default:');
    });
  });

  describe('OPTION and OPTIONS fields', () => {
    const colors = {
      id: 'colors',
      name: 'colors',
      displayName: 'Colors',
      type: SchemaType.ENUM,
      values: [
        { name: 'Zebra', value: 'z' },
        { name: 'Apple', value: 'a' },
      ],
    } as unknown as Schema;
    const root = schema([
      { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', translatable: true } as never,
      { name: 'tags', kind: SchemaFieldKind.OPTIONS, source: 'colors', translatable: true } as never,
    ]);
    const textOf = (fixture: { nativeElement: HTMLElement }) => (fixture.nativeElement.textContent ?? '').replace(/\s+/g, ' ');

    it("keeps the enum's own order and leaves the shared enum as it is", () => {
      const { component } = setup({ schemas: [root, colors] });
      expect(
        component
          .schemaEnumMapByName()
          .get('colors')
          ?.values?.map(it => it.value),
      ).toEqual(['z', 'a']);
      expect((colors as unknown as { values: { value: string }[] }).values.map(it => it.value)).toEqual(['z', 'a']);
    });

    it('says which values the enum no longer has', () => {
      const data: ContentData = { _id: '1', _schema: 'root-1', color: 'gone', tags: ['a', 'old', 'older'] };
      const { fixture } = setup({ schemas: [root, colors], data });
      fixture.detectChanges();

      expect(textOf(fixture)).toContain("'gone' was removed from Colors: the API leaves it out.");
      expect(textOf(fixture)).toContain("'old', 'older' were removed from Colors: the API leaves them out.");
    });

    it('keeps the values the enum no longer has until Remove takes them out', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1', color: 'gone', tags: ['a', 'old'] };
      const { component } = setup({ schemas: [root, colors], data });
      const [color, tags] = (root.fields ?? []) as SchemaField[];

      component.form.controls['tags'].markAsDirty();
      vi.advanceTimersByTime(600);
      expect(data['color']).toBe('gone');
      expect(data['tags']).toEqual(['a', 'old']);

      component.removeUnlistedOptions(color);
      component.removeUnlistedOptions(tags);
      vi.advanceTimersByTime(600);
      expect('color' in data).toBe(false);
      expect(data['tags']).toEqual(['a']);
      expect(component.unlistedOptionsMessage(color)).toBeUndefined();
      expect(component.unlistedOptionsMessage(tags)).toBeUndefined();
      vi.useRealTimers();
    });

    it("names the default locale's values in another locale's placeholder", () => {
      const data: ContentData = { _id: '1', _schema: 'root-1', color: 'a', tags: ['z', 'a'] };
      const { component } = setup({ schemas: [root, colors], data, locale: { id: 'fr', name: 'French' } });
      const [color, tags] = (root.fields ?? []) as SchemaField[];

      expect(component['optionPlaceholder'](color)).toBe('Apple');
      expect(component['optionPlaceholder'](tags)).toBe('Zebra, Apple');
    });

    it("stores an OPTIONS selection in the enum's order, whatever the order it was picked in", () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      const { fixture, component } = setup({ schemas: [root, colors], data });
      fixture.detectChanges();

      component.form.controls['tags'].setValue(['a', 'gone', 'z']);
      vi.advanceTimersByTime(600);

      expect(data['tags']).toEqual(['z', 'a', 'gone']);
      vi.useRealTimers();
    });

    it('names the values in a block preview', () => {
      const { component } = setup({ schemas: [root, colors] });
      const previewSchema = {
        previewField: 'tags',
        fields: [{ name: 'tags', kind: SchemaFieldKind.OPTIONS, source: 'colors' }],
      } as unknown as SchemaComponent;
      expect(component.previewText({ _id: '1', _schema: 'x', tags: ['a', 'gone'] }, previewSchema, 'en')).toBe('Apple, gone');
      expect(component.previewText({ _id: '1', _schema: 'x', tags: ['a', 'z'] }, previewSchema, 'en')).toBe('Zebra, Apple');
    });
  });

  describe('LINK, REFERENCE and ASSET fields', () => {
    const root = schema([
      { name: 'title', kind: SchemaFieldKind.TEXT } as never,
      { name: 'link', kind: SchemaFieldKind.LINK } as never,
      { name: 'ref', kind: SchemaFieldKind.REFERENCE } as never,
      { name: 'asset', kind: SchemaFieldKind.ASSET } as never,
    ]);

    it('stores no value for a picker nobody filled when another field changes', () => {
      vi.useFakeTimers();
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      const { fixture, component } = setup({ schemas: [root], data });
      fixture.detectChanges();

      component.form.controls['title'].setValue('Hello');
      vi.advanceTimersByTime(600);

      expect(data).toEqual({ _id: '1', _schema: 'root-1', title: 'Hello' });
      vi.useRealTimers();
    });

    it('refuses a link that runs script', () => {
      const { fixture, component } = setup({ schemas: [root] });
      fixture.detectChanges();
      const uri = component.form.get(['link', 'uri'])!;

      uri.setValue('javascript:alert(1)');

      expect(uri.errors).toEqual({ unsafeUrl: { scheme: 'javascript' } });
    });
  });

  describe('previewText', () => {
    it('shows a BOOLEAN preview field as Yes or No', () => {
      const { component } = setup({ locale: { id: 'fr', name: 'French' } });
      const previewSchema = {
        previewField: 'on',
        fields: [{ name: 'on', kind: 'boolean', translatable: true }],
      } as unknown as SchemaComponent;
      expect(component.previewText({ _id: '1', _schema: 'x', on: true }, previewSchema, 'fr')).toBe('Yes');
      expect(component.previewText({ _id: '1', _schema: 'x', on: true, on_i18n_fr: false }, previewSchema, 'fr')).toBe('No');
    });

    it('returns the base value on the default locale', () => {
      const { component } = setup();
      const previewSchema = { previewField: 'title', fields: [{ name: 'title', translatable: true }] } as unknown as SchemaComponent;
      expect(component.previewText({ _id: '1', _schema: 'x', title: 'Hello' }, previewSchema, 'default')).toBe('Hello');
    });

    it('returns the locale-suffixed value for a translatable preview field on a non-default locale', () => {
      const { component } = setup({ locale: { id: 'fr', name: 'French' } });
      const previewSchema = { previewField: 'title', fields: [{ name: 'title', translatable: true }] } as unknown as SchemaComponent;
      const content = { _id: '1', _schema: 'x', title: 'Hello', title_i18n_fr: 'Bonjour' };
      expect(component.previewText(content, previewSchema, 'fr')).toBe('Bonjour');
    });

    it('falls back to the default locale value when the locale has none, as the API serves it', () => {
      const { component } = setup({ locale: { id: 'fr', name: 'French' } });
      const previewSchema = { previewField: 'title', fields: [{ name: 'title', translatable: true }] } as unknown as SchemaComponent;

      expect(component.previewText({ _id: '1', _schema: 'x', title: 'Hello' }, previewSchema, 'fr')).toBe('Hello');
      expect(component.previewText({ _id: '1', _schema: 'x', title: 'Hello', title_i18n_fr: '' }, previewSchema, 'fr')).toBe('');
    });

    it('returns undefined when the schema has no previewField', () => {
      const { component } = setup();
      const previewSchema = {} as SchemaComponent;
      expect(component.previewText({ _id: '1', _schema: 'x' }, previewSchema, 'default')).toBeUndefined();
    });
  });

  describe('schemaDropDrop', () => {
    it('reorders the array and emits structureChange', () => {
      const { component } = setup();
      const events: string[] = [];
      component.structureChange.subscribe(e => events.push(e));
      const data = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];

      component.schemaDropDrop({ previousIndex: 0, currentIndex: 2 } as never, data);

      expect(data.map(it => it._id)).toEqual(['b', 'c', 'a']);
      expect(events).toEqual(['schemaDropDrop from-0 to-2']);
    });

    it('is a no-op when previousIndex equals currentIndex', () => {
      const { component } = setup();
      const events: string[] = [];
      component.structureChange.subscribe(e => events.push(e));
      const data = [{ _id: 'a' }, { _id: 'b' }];

      component.schemaDropDrop({ previousIndex: 1, currentIndex: 1 } as never, data);

      expect(data.map(it => it._id)).toEqual(['a', 'b']);
      expect(events).toEqual([]);
    });
  });

  describe('output emissions', () => {
    it('navigationTo emits schemaChange with the given ids', () => {
      const { component } = setup();
      const events: unknown[] = [];
      component.schemaChange.subscribe(e => events.push(e));
      component.navigationTo('content-1', 'field-1', 'schema-1');
      expect(events).toEqual([{ contentId: 'content-1', fieldName: 'field-1', schemaName: 'schema-1' }]);
    });

    it('onFieldHover emits schemaHover using data()._id/schema', () => {
      const { component } = setup({ data: { _id: '1', _schema: 'root-1' } });
      const events: unknown[] = [];
      component.schemaHover.subscribe(e => events.push(e));
      component.onFieldHover('title');
      expect(events).toEqual([{ id: '1', schema: 'root-1', field: 'title' }]);
    });

    it('onItemHover emits schemaHover using the given item', () => {
      const { component } = setup();
      const events: unknown[] = [];
      component.schemaHover.subscribe(e => events.push(e));
      component.onItemHover({ _id: '2', _schema: 'child-1' });
      expect(events).toEqual([{ id: '2', schema: 'child-1' }]);
    });

    it('onSchemaLeave emits schemaLeave', () => {
      const { component } = setup();
      let emitted = false;
      component.schemaLeave.subscribe(() => (emitted = true));
      component.onSchemaLeave();
      expect(emitted).toBe(true);
    });
  });

  describe('change detection', () => {
    // Renders a minimal stub template instead of the real one — the real template pulls in ~10
    // heavy child editors/selectors we don't want to instantiate here. This lets us observe actual
    // rendered DOM through real change-detection cycles without any manual detectChanges() calls
    // of our own, isolating whether the component's own cd.detectChanges()/markForCheck() calls are
    // what keep the view in sync.
    function setupRendered(config: { schemas?: Schema[]; data?: ContentData } = {}) {
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Router, useValue: {} }],
      });
      TestBed.overrideComponent(EditDocumentSchemaComponent, {
        set: { template: `<div class="loading-marker">{{ isFormLoading() }}</div><div class="valid-marker">{{ form.valid }}</div>` },
      });
      const fixture = TestBed.createComponent(EditDocumentSchemaComponent);
      fixture.componentRef.setInput('schemas', config.schemas ?? []);
      fixture.componentRef.setInput('selectedLocale', CONTENT_DEFAULT_LOCALE);
      fixture.componentRef.setInput('availableLocales', [CONTENT_DEFAULT_LOCALE]);
      fixture.componentRef.setInput('data', config.data ?? { _id: '1', _schema: 'root-1' });
      fixture.detectChanges(); // initial render + flush constructor effects, incl. form generation
      return { fixture, component: fixture.componentInstance };
    }

    it('reflects a locale change to the loading-marker without an explicit fixture.detectChanges() call', () => {
      const { fixture } = setupRendered();
      fixture.componentRef.setInput('selectedLocale', { id: 'fr', name: 'French' });
      TestBed.tick();
      expect(fixture.nativeElement.querySelector('.loading-marker').textContent.trim()).toBe('false');
    });

    it('reflects a form validity change via onAssetsChange without an explicit fixture.detectChanges() call', () => {
      const rootSchema = schema([{ name: 'title', kind: SchemaFieldKind.TEXT, required: true } as never]);
      const { fixture, component } = setupRendered({ schemas: [rootSchema] });
      expect(fixture.nativeElement.querySelector('.valid-marker').textContent.trim()).toBe('false'); // required title empty -> invalid

      component.form.controls['title'].setValue('Hello');
      component.onAssetsChange();
      TestBed.tick();

      expect(fixture.nativeElement.querySelector('.valid-marker').textContent.trim()).toBe('true');
    });

    it('paints the intermediate loading=true frame mid-onChanged, before generateForm runs', () => {
      const { fixture, component } = setupRendered();
      let midCallSnapshot: string | undefined;
      const originalGenerateForm = component.generateForm.bind(component);
      vi.spyOn(component, 'generateForm').mockImplementation(() => {
        midCallSnapshot = fixture.nativeElement.querySelector('.loading-marker').textContent.trim();
        return originalGenerateForm();
      });

      fixture.componentRef.setInput('selectedLocale', { id: 'fr', name: 'French' });
      TestBed.tick();

      expect(midCallSnapshot).toBe('true');
    });
  });

  describe('deprecated fields', () => {
    const block = { id: 'block', name: 'block', displayName: 'Block', type: SchemaType.NODE, fields: [] } as unknown as Schema;
    const page = schema([
      { name: 'title', kind: SchemaFieldKind.TEXT },
      { name: 'old', kind: SchemaFieldKind.TEXT, required: true, deprecated: true, deprecatedDescription: 'Use title' },
      { name: 'flag', kind: SchemaFieldKind.BOOLEAN, deprecated: true },
      { name: 'blocks', kind: SchemaFieldKind.SCHEMAS, schemas: ['block'], deprecated: true },
    ] as never);

    function render(data: ContentData, readOnly = false) {
      const { fixture, component } = setup({ schemas: [page, block], data, readOnly });
      fixture.componentRef.setInput('space', { id: 'space-1' });
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      const field = (name: string) => host.querySelector<HTMLElement>(`[data-schema-field="${name}"]`);
      const shown = () => [...host.querySelectorAll('[data-schema-field]')].map(it => it.getAttribute('data-schema-field'));
      const button = (text: string) => [...host.querySelectorAll('button')].find(it => it.textContent?.trim() === text);
      const text = () => (host.textContent ?? '').replace(/\s+/g, ' ');
      return { fixture, component, host, field, shown, button, text };
    }

    it('are marked, with their message, and never required', () => {
      const { field, component } = render({ _id: '1', _schema: 'root-1', old: 'x' });

      expect(field('old')?.querySelector('label')?.textContent).toMatch(/old\s*Deprecated/);
      expect(field('old')?.querySelector('[data-slot="field-description"]')?.textContent?.trim()).toBe('Use title');
      expect(field('old')?.textContent).not.toContain('(required)');
      expect(field('title')?.querySelector('ll-deprecated-badge')).toBeNull();
      component.form.controls['old'].setValue('');
      expect(component.form.valid).toBe(true);
    });

    it.each(Object.values(SchemaFieldKind))('show the badge at the name and the message right under it: %s', kind => {
      const fields = [{ name: 'gone', kind, displayName: 'Gone', deprecated: true, deprecatedDescription: 'Use title' }];
      const { fixture } = setup({ schemas: [schema(fields as never)], data: { _id: '1', _schema: 'root-1' } });
      fixture.componentRef.setInput('space', { id: 'space-1' });
      fixture.detectChanges();
      const show = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(it => it.textContent?.trim() === 'Show');
      show!.click();
      fixture.detectChanges();

      const field = (fixture.nativeElement as HTMLElement).querySelector('[data-schema-field="gone"]')!;
      const badges = field.querySelectorAll('ll-deprecated-badge');
      expect(badges).toHaveLength(1);
      const name = badges[0].closest('label, legend');
      expect(name?.textContent).toMatch(/Gone\s*Deprecated/);
      expect(name?.nextElementSibling?.matches('ll-deprecation-message')).toBe(true);
      expect(name?.nextElementSibling?.textContent?.trim()).toBe('Use title');
    });

    it('show the message above the description, where a block field has both', () => {
      const fields = [
        {
          name: 'both',
          kind: SchemaFieldKind.SCHEMAS,
          deprecated: true,
          deprecatedDescription: 'Use body',
          description: 'Up to six cards',
        },
        { name: 'kept', kind: SchemaFieldKind.SCHEMAS, deprecatedDescription: 'Left over', description: 'The page' },
      ];
      const { fixture } = setup({ schemas: [schema(fields as never)], data: { _id: '1', _schema: 'root-1' } });
      fixture.componentRef.setInput('space', { id: 'space-1' });
      fixture.detectChanges();
      const show = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(it => it.textContent?.trim() === 'Show');
      show!.click();
      fixture.detectChanges();

      const texts = (name: string) =>
        [...(fixture.nativeElement as HTMLElement).querySelectorAll(`[data-schema-field="${name}"] [data-slot="field-description"]`)].map(
          it => it.textContent?.trim(),
        );
      expect(texts('both')).toEqual(['Use body', 'Up to six cards']);
      expect(texts('kept')).toEqual(['The page']);
    });

    it('are hidden without a value until Show; the next block hides its own again', () => {
      const { fixture, shown, button, text } = render({ _id: '1', _schema: 'root-1', old: 'x' });
      expect(shown()).toEqual(['title', 'old']);
      expect(text()).toContain('2 deprecated fields without a value are hidden.');

      button('Show')!.click();
      fixture.detectChanges();
      expect(shown()).toEqual(['title', 'old', 'flag', 'blocks']);
      expect(text()).not.toContain('hidden');

      fixture.componentRef.setInput('data', { _id: '2', _schema: 'root-1', old: 'x', flag: true });
      fixture.detectChanges();
      expect(shown()).toEqual(['title', 'old', 'flag']);
      expect(text()).toContain('1 deprecated field without a value is hidden.');
    });

    it('stay while they are emptied', () => {
      const { fixture, component, shown } = render({ _id: '1', _schema: 'root-1', old: 'x' });

      component.form.controls['old'].setValue('');
      fixture.detectChanges();

      expect(shown()).toContain('old');
    });

    it('are shown when one is asked for (a click on the page)', () => {
      const { fixture, shown } = render({ _id: '1', _schema: 'root-1' });

      fixture.componentRef.setInput('clickSchemaField', { id: '1', field: 'old' });
      fixture.detectChanges();

      expect(shown()).toContain('old');
    });

    it('take no new blocks; those there can be moved and deleted', () => {
      const { field } = render({ _id: '1', _schema: 'root-1', blocks: [{ _id: 'b1', _schema: 'block' }] });

      const labels = [...field('blocks')!.querySelectorAll('button[aria-label]')].map(it => it.getAttribute('aria-label'));
      expect(labels).toContain('Delete');
      expect(labels.filter(it => /add|clone/i.test(it ?? ''))).toEqual([]);
    });

    it('get no value from an edit of another field, a switch neither', () => {
      const data: ContentData = { _id: '1', _schema: 'root-1' };
      const { component } = render(data);

      component.form.controls['title'].setValue('Hello');

      expect(JSON.parse(JSON.stringify(data))).toEqual({ _id: '1', _schema: 'root-1', title: 'Hello' });
    });

    it('can have the value of a switch removed, off included', () => {
      const data: ContentData = { _id: '1', _schema: 'root-1', flag: false };
      const { fixture, component, button } = render(data);

      button('Remove Value')!.click();
      fixture.detectChanges();
      expect('flag' in data).toBe(false);
      expect(button('Remove Value')).toBeUndefined();

      component.form.controls['title'].setValue('Hello');
      expect('flag' in data).toBe(false);
    });

    it('offer nothing that changes them when read-only', () => {
      const { button, shown } = render({ _id: '1', _schema: 'root-1', flag: true }, true);

      expect(button('Remove Value')).toBeUndefined();
      expect(shown()).toEqual(['title', 'flag']);
    });
  });

  describe('deprecated schemas and values', () => {
    const node = (name: string, over: object = {}) =>
      ({ id: name, name, displayName: name.toUpperCase(), type: SchemaType.NODE, fields: [], ...over }) as unknown as Schema;
    const gone = { deprecated: true, deprecatedDescription: 'Use card' };
    const colors = {
      id: 'colors',
      name: 'colors',
      type: SchemaType.ENUM,
      values: [
        { name: 'Red', value: 'red' },
        { name: 'Blue', value: 'blue', deprecated: true, deprecatedDescription: 'Use Navy' },
        { name: 'Pink', value: 'pink', deprecated: true },
      ],
    } as unknown as Schema;
    const color = { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors' };
    const tags = { name: 'tags', kind: SchemaFieldKind.OPTIONS, source: 'colors' };

    function render(root: SchemaComponent, others: Schema[], data: object) {
      const { fixture, component } = setup({ schemas: [root, ...others], data: { _id: '1', _schema: 'root-1', ...data } });
      fixture.componentRef.setInput('space', { id: 'space-1' });
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      const field = (name: string) => host.querySelector<HTMLElement>(`[data-schema-field="${name}"]`)!;
      const buttons = (name: string) => [...field(name).querySelectorAll('button[aria-label]')].map(it => it.getAttribute('aria-label'));
      const messages = (name: string) => [...field(name).querySelectorAll('ll-deprecation-message')].map(it => it.textContent?.trim());
      // The values listed; one in brackets can not be chosen.
      const offered = (it: object) =>
        component['optionChoices'](it as never).map(({ item, disabled }) => (disabled ? `(${item.value})` : item.value));
      return { fixture, component, host, buttons, messages, offered };
    }

    it('say so above the form of a document or block whose schema is deprecated, and leave it editable', () => {
      const title = { name: 'title', kind: SchemaFieldKind.TEXT };
      const { host, component } = render({ ...schema([title] as never), displayName: 'Page', ...gone } as SchemaComponent, [], {});
      expect(host.querySelector('ll-deprecation-notice')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Page is deprecated. Use card');
      expect(component.form.controls['title'].enabled).toBe(true);
      TestBed.resetTestingModule();

      expect(render(schema([title] as never), [], {}).host.querySelector('ll-deprecation-notice')).toBeNull();
    });

    it('a deprecated schema can not be chosen for a new block; a block of it gets a badge, the message and no copy', () => {
      const body = { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card', 'banner'] };
      const blocks = [
        { _id: 'b1', _schema: 'banner' },
        { _id: 'b2', _schema: 'card' },
      ];
      const { component, buttons, messages, host } = render(schema([body] as never), [node('card'), node('banner', gone)], {
        body: blocks,
      });

      const choices = component['schemaChoices']({ ...body, schemas: ['banner', 'card'] } as never);
      expect(choices.map(it => [it.item.name, it.disabled])).toEqual([
        ['card', false],
        ['banner', true],
      ]);
      expect(host.querySelectorAll('ll-deprecated-badge')).toHaveLength(1);
      expect(messages('body')).toEqual(['Use card']);
      expect(buttons('body').filter(it => /clone/i.test(it ?? ''))).toHaveLength(1);
      expect(buttons('body').filter(it => it === 'Delete')).toHaveLength(2);
    });

    it('a field that allows only deprecated schemas still lists them, and is not required', () => {
      const fields = [
        { name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['banner'], required: true },
        { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['banner'], required: true },
      ];
      const { component, buttons } = render(schema(fields as never), [node('banner', gone)], { body: [{ _id: 'b1', _schema: 'banner' }] });

      expect(buttons('hero').filter(it => /add|clone/i.test(it ?? ''))).toEqual(['Add Schema']);
      expect(buttons('body').filter(it => /add|clone/i.test(it ?? ''))).toEqual([
        'Add Schema at the end',
        'Add Schema above',
        'Add Schema below',
      ]);
      for (const field of fields) expect(component['schemaChoices'](field as never).map(it => it.disabled)).toEqual([true]);
      expect(fields.map(it => component.isRequiredHere(it as never))).toEqual([false, false]);
    });

    it('a deprecated value is listed last, to be chosen only where it is already, and named under the field', () => {
      const { offered, messages } = render(schema([color, tags] as never), [colors], { color: 'blue', tags: ['red', 'pink'] });

      expect(offered(color)).toEqual(['red', 'blue', '(pink)']);
      expect(offered(tags)).toEqual(['red', '(blue)', 'pink']);
      expect(messages('color')).toEqual(['Blue is deprecated: Use Navy']);
      expect(messages('tags')).toEqual(['Pink is deprecated.']);
      TestBed.resetTestingModule();

      const empty = render(schema([color, tags] as never), [colors], {});
      expect([empty.offered(color), empty.offered(tags)]).toEqual([
        ['red', '(blue)', '(pink)'],
        ['red', '(blue)', '(pink)'],
      ]);
    });

    it('a deprecated value changed by mistake can be picked again, until the document is opened anew', () => {
      const { fixture, component, offered, messages } = render(schema([color] as never), [colors], { color: 'blue' });

      component.form.controls['color'].setValue('red');
      fixture.detectChanges();
      expect(offered(color)).toEqual(['red', 'blue', '(pink)']);
      expect(messages('color')).toEqual([]);

      fixture.componentRef.setInput('data', { _id: '2', _schema: 'root-1', color: 'red' });
      fixture.detectChanges();
      expect(offered(color)).toEqual(['red', '(blue)', '(pink)']);
    });
  });

  describe('read-only', () => {
    const block = { id: 'block', name: 'block', displayName: 'Block', type: SchemaType.NODE, fields: [] } as unknown as Schema;
    const enumeration = {
      id: 'color',
      name: 'color',
      type: SchemaType.ENUM,
      values: [{ name: 'Red', value: 'red' }],
    } as unknown as Schema;
    const root = schema([
      { name: 'title', kind: SchemaFieldKind.TEXT },
      { name: 'color', kind: SchemaFieldKind.OPTION, source: 'color' },
      { name: 'link', kind: SchemaFieldKind.LINK },
      { name: 'image', kind: SchemaFieldKind.ASSET },
      { name: 'one', kind: SchemaFieldKind.SCHEMA, schemas: ['block'] },
      { name: 'many', kind: SchemaFieldKind.SCHEMAS, schemas: ['block'] },
    ] as never);
    const stored = (): ContentData => ({
      _id: '1',
      _schema: 'root-1',
      title: 'Hello',
      color: 'red',
      one: { _id: 'b1', _schema: 'block' },
      many: [
        { _id: 'b2', _schema: 'block' },
        { _id: 'b3', _schema: 'block' },
      ],
    });

    function render(readOnly: boolean) {
      const data = stored();
      const { fixture, component } = setup({ schemas: [root, block, enumeration], data, readOnly });
      fixture.componentRef.setInput('space', { id: 'space-1' });
      const edits: string[] = [];
      component.formChange.subscribe(it => edits.push(it));
      component.structureChange.subscribe(it => edits.push(it));
      fixture.detectChanges();
      return { fixture, component, data, edits, host: fixture.nativeElement as HTMLElement };
    }

    const labels = (host: HTMLElement) => [...host.querySelectorAll('button[aria-label]')].map(it => it.getAttribute('aria-label'));

    it('disables every field and offers no button that changes a block', () => {
      const { component, host } = render(true);

      expect(component.form.disabled).toBe(true);
      expect(host.querySelector<HTMLInputElement>('#schema-field-title')?.disabled).toBe(true);
      expect(host.querySelector<HTMLInputElement>('#schema-field-title')?.value).toBe('Hello');
      expect(labels(host).filter(it => /schema|delete|move/i.test(it ?? ''))).toEqual([]);
      const enabled = [...host.querySelectorAll('button')].filter(it => !it.disabled).map(it => it.outerHTML);
      expect(enabled).toEqual([]);
    });

    it('offers them all when the document can be edited', () => {
      const { component, host } = render(false);

      expect(component.form.enabled).toBe(true);
      expect(labels(host).filter(it => it === 'Delete')).toHaveLength(3);
      expect(labels(host)).toContain('Add Schema at the end');
    });

    it('opens blocks, and leaves the document as it was', () => {
      const { component, data, edits, host } = render(true);
      const opened: unknown[] = [];
      component.schemaChange.subscribe(it => opened.push(it));

      host.querySelector<HTMLElement>('#b2')?.click();

      expect(opened).toEqual([{ contentId: 'b2', fieldName: 'many', schemaName: 'block' }]);
      // The link and asset pickers filled in their empty groups: none of it reached the document.
      expect(data).toEqual(stored());
      expect(edits).toEqual([]);
    });

    it('can be edited once the role allows it', () => {
      const { fixture, component, data } = render(true);

      fixture.componentRef.setInput('readOnly', false);
      TestBed.tick();
      component.form.controls['title'].setValue('Changed');

      expect(data['title']).toBe('Changed');
    });
  });

  describe('focusing a field (a click on the page, an item of the Errors list)', () => {
    const fields = [
      { name: 'title', kind: SchemaFieldKind.TEXT, translatable: true },
      { name: 'size', kind: SchemaFieldKind.OPTION, source: 'sizes' },
      { name: 'body', kind: SchemaFieldKind.RICH_TEXT, translatable: true },
      { name: 'image', kind: SchemaFieldKind.ASSET },
      { name: 'blocks', kind: SchemaFieldKind.SCHEMAS, schemas: ['block'] },
    ] as never;
    const page = schema(fields, 'page');
    const block = { ...schema(fields, 'block'), type: SchemaType.NODE } as SchemaComponent;
    const sizes = { id: 'sizes', name: 'sizes', type: SchemaType.ENUM, values: [{ name: 'Small', value: 's' }] } as Schema;
    const de: Locale = { id: 'de', name: 'German' };

    function render() {
      const { fixture } = setup({ schemas: [page, block, sizes], data: { _id: 'd1', _schema: 'page' } });
      const host = fixture.nativeElement as HTMLElement;
      document.body.append(host);
      fixture.componentRef.setInput('space', { id: 'space-1' });
      fixture.detectChanges();
      const focus = (id: string, field: string) => {
        fixture.componentRef.setInput('clickSchemaField', { id, field });
        fixture.detectChanges();
      };
      const focused = () => document.activeElement?.closest('[data-schema-field]')?.getAttribute('data-schema-field');
      return { fixture, host, focus, focused };
    }

    it.each(['title', 'size', 'body', 'image', 'blocks'])('focuses %s, whatever its kind', field => {
      const { focus, focused } = render();

      focus('d1', field);

      expect(focused()).toBe(field);
    });

    it('focuses the text of a rich text field, not its toolbar', () => {
      const { focus } = render();

      focus('d1', 'body');

      expect(document.activeElement?.getAttribute('contenteditable')).toBe('true');
    });

    it('focuses the field of the new form when the block and the locale change with it', () => {
      const { fixture, host, focused } = render();
      const before = host.querySelector('#schema-field-title');

      fixture.componentRef.setInput('data', { _id: 'b1', _schema: 'block' });
      fixture.componentRef.setInput('selectedLocale', de);
      fixture.componentRef.setInput('clickSchemaField', { id: 'b1', field: 'title' });
      fixture.detectChanges();

      expect(focused()).toBe('title');
      expect(document.activeElement).toBe(host.querySelector('#schema-field-title'));
      expect(document.activeElement).not.toBe(before);
    });

    it('answers a request once: the next form keeps its focus, a new request moves it again', () => {
      const { fixture, focus, focused } = render();
      focus('d1', 'title');

      fixture.componentRef.setInput('selectedLocale', de);
      fixture.detectChanges();
      expect(focused()).toBeUndefined();

      focus('d1', 'title');
      expect(focused()).toBe('title');
    });

    it('leaves a field of the same name in another block alone', () => {
      const { focus, focused } = render();

      focus('another-block', 'title');

      expect(focused()).toBeUndefined();
    });
  });
});
