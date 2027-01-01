import { HttpErrorResponse } from '@angular/common/http';
import { TRANSLATE_NOT_CONFIGURED } from '@core/utils/translate-error';
import { TestBed } from '@angular/core/testing';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { Router } from '@angular/router';
import {
  CONTENT_DEFAULT_LOCALE,
  ContentDocument,
  ContentKind,
  Locale,
  Schema,
  SchemaFieldKind,
  SchemaType,
  Space,
  UserRole,
} from '@localess/shared';
import { ContentService } from '@core/services/content.service';
import { NotificationService } from '@core/services/notification.service';
import { PlatformService } from '@core/services/platform.service';
import { SpaceTokenService } from '@core/services/space-token.service';
import { TranslateService, TranslateStepsResult } from '@core/services/translate.service';
import { SpaceStore } from '@core/stores/space.store';
import { computed, signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { ContentPreviewComponent } from '../content-preview/content-preview.component';
import { EditDocumentComponent } from './edit-document.component';

const en: Locale = { id: 'en', name: 'English' };
const de: Locale = { id: 'de', name: 'German' };

const rootSchema: Schema = {
  id: 'root1',
  name: 'root1',
  type: SchemaType.ROOT,
  fields: [{ name: 'child', kind: SchemaFieldKind.SCHEMA, schemas: ['child1'] } as never],
} as unknown as Schema;

const childSchema: Schema = { id: 'child1', name: 'child1', type: SchemaType.NODE, fields: [] } as unknown as Schema;

/** The selected space with its locales (`spaceLocales`, as `GET /spaces/:id` answers them); `en` the default. */
function space(overrides: Partial<Space> & { locales?: Locale[] } = {}): Space {
  const { locales = [en, de], ...rest } = overrides;
  return {
    id: 'space-1',
    name: 'Space 1',
    defaultLocaleId: 'en',
    defaultLocale: en,
    spaceLocales: locales.map((locale, position) => ({ spaceId: 'space-1', localeId: locale.id, position, createdAt: '', locale })),
    ...rest,
  } as Space;
}

function documentOf(data?: object | string): ContentDocument {
  return {
    id: 'doc1',
    kind: ContentKind.DOCUMENT,
    name: 'Doc',
    slug: 'doc',
    fullSlug: 'doc',
    schema: 'root1',
    data,
    updatedAt: { seconds: 1000 },
  } as unknown as ContentDocument;
}

describe('EditDocumentComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function setup(
    document: ContentDocument,
    options: { schemas?: Schema[]; selectedSpace?: Space; documentIds?: string[]; role?: UserRole } = {},
  ) {
    const schemas = signal(options.schemas ?? [rootSchema, childSchema]);
    const contentById = signal(new Map((options.documentIds ?? []).map(id => [id, { id, kind: ContentKind.DOCUMENT }])));
    const selectedSpace = signal(options.selectedSpace ?? space());

    const publish = vi.fn().mockReturnValue(of(undefined));
    const unpublish = vi.fn().mockReturnValue(of(undefined));
    const resolve = vi.fn().mockReturnValue(of({ assets: {}, links: {}, references: {} }));
    const updateDocumentData = vi.fn().mockReturnValue(of(undefined));
    const translateInSteps = vi.fn().mockReturnValue(of({ items: [], failed: [], done: 0 }));
    const temporaryToken = vi.fn().mockReturnValue(of('token1'));
    const isActionSave = vi.fn().mockReturnValue(false);
    const navigate = vi.fn();
    const success = vi.fn();
    const error = vi.fn();
    const info = vi.fn();
    const warning = vi.fn();
    const open = vi.fn();

    TestBed.overrideComponent(EditDocumentComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: ContentService, useValue: { publish, unpublish, updateData: updateDocumentData, resolve } },
        { provide: TranslateService, useValue: { translateInSteps } },
        { provide: SpaceTokenService, useValue: { temporaryToken } },
        { provide: HlmDialogService, useValue: { open } },
        { provide: NotificationService, useValue: { success, error, info, warning } },
        { provide: PlatformService, useValue: { isActionSave } },
        { provide: Router, useValue: { navigate } },
        {
          provide: SpaceStore,
          useValue: {
            role: signal<UserRole>(options.role ?? 'editor'),
            documents: signal([]),
            schemas,
            selectedSpace,
            locales: computed(() => (selectedSpace()?.spaceLocales ?? []).flatMap(it => (it.locale ? [it.locale] : []))),
            defaultLocale: computed(() => selectedSpace()?.defaultLocale),
            schemasLoaded: signal(true),
            contentsLoaded: signal(true),
            contentById,
            assetFilesLoaded: signal(false),
            assetFileById: signal(new Map()),
            loadAssetFiles: vi.fn(),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(EditDocumentComponent);
    fixture.componentRef.setInput('spaceId', 'space-1');
    fixture.componentRef.setInput('contentId', 'doc1');
    fixture.componentRef.setInput('document', document);
    fixture.detectChanges();
    return {
      component: fixture.componentInstance,
      fixture,
      schemas,
      selectedSpace,
      publish,
      unpublish,
      updateDocumentData,
      resolve,
      translateInSteps,
      temporaryToken,
      isActionSave,
      navigate,
      success,
      error,
      info,
      warning,
      open,
    };
  }

  describe('selectedLocale', () => {
    it('keeps the chosen locale when the live space list re-emits (new objects, same locales)', () => {
      const { component, fixture, selectedSpace } = setup(documentOf(undefined));
      component.selectedLocale.set(de);

      selectedSpace.set(space());
      fixture.detectChanges();

      expect(component.selectedLocale().id).toBe('de');
    });

    it('falls back to the default locale when the chosen one is removed from the space', () => {
      const { component, fixture, selectedSpace } = setup(documentOf(undefined));
      component.selectedLocale.set(de);

      selectedSpace.set(space({ locales: [en] }));
      fixture.detectChanges();

      expect(component.selectedLocale().id).toBe(CONTENT_DEFAULT_LOCALE.id);
    });
  });

  describe('onPreviewSchemaSelect', () => {
    it("focuses a field of the document itself (no block in between) when it's clicked on the preview", () => {
      const { component } = setup(documentOf({ _id: 'd1', _schema: 'root1', title: 'Hi' }));

      component.onPreviewSchemaSelect({ id: 'd1', schema: 'root1', field: 'title' });

      expect(component.clickSchemaField()).toEqual({ id: 'd1', field: 'title' });
    });
  });

  describe('Errors list', () => {
    const page = {
      ...rootSchema,
      fields: [
        { name: 'child', kind: SchemaFieldKind.SCHEMA, schemas: ['child1'] },
        { name: 'list', kind: SchemaFieldKind.SCHEMAS, schemas: ['child1'] },
      ],
    } as unknown as Schema;
    const block = {
      ...childSchema,
      fields: [
        { name: 'title', kind: SchemaFieldKind.TEXT, translatable: true, minLength: 3 },
        { name: 'text', kind: SchemaFieldKind.TEXT, translatable: true, minLength: 3 },
        { name: 'inner', kind: SchemaFieldKind.SCHEMAS, schemas: ['child1'] },
      ],
    } as unknown as Schema;
    const data = () => ({
      _id: 'd1',
      _schema: 'root1',
      list: [
        { _id: 'b1', _schema: 'child1', title: 'Hello' },
        {
          _id: 'b2',
          _schema: 'child1',
          inner: [{ _id: 'b3', _schema: 'child1', title: 'Hello', title_i18n_de: 'Hi', text_i18n_de: 'No' }],
        },
      ],
    });

    function saved() {
      const result = setup(documentOf(data()), { schemas: [page, block] });
      result.component.save();
      return result;
    }

    it("opens the error's block, at any depth, in its locale, and asks for its field", () => {
      const { component } = saved();
      expect(component.contentErrors.map(it => [it.contentId, it.locale, it.fieldName])).toEqual([
        ['b3', 'de', 'title'],
        ['b3', 'de', 'text'],
      ]);

      component.onErrorSelect(component.contentErrors[1]);

      expect(component.selectedLocale().id).toBe('de');
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['d1', 'b2', 'b3']);
      expect(component.selectedDocumentData._id).toBe('b3');
      expect(component.clickSchemaField()).toEqual({ id: 'b3', field: 'text' });
    });

    it('asks again when the same error is clicked again', () => {
      const { component } = saved();
      component.onErrorSelect(component.contentErrors[0]);
      const first = component.clickSchemaField();

      component.onErrorSelect(component.contentErrors[0]);

      expect(component.clickSchemaField()).toEqual(first);
      expect(component.clickSchemaField()).not.toBe(first);
    });

    it('drops the errors of a removed block', () => {
      const { component } = saved();

      (component.documentData['list'] as unknown[]).pop();
      component.onStructureChange();

      expect(component.contentErrors).toEqual([]);
      expect(component.documentBlockIds()).toEqual(new Set(['d1', 'b1']));
    });
  });

  describe('ngOnInit', () => {
    it('generates a new document id/schema when the document has no data', () => {
      const { component } = setup(documentOf(undefined));

      expect(component.documentData._schema).toBe('root1');
      expect(component.documentData._id).toBeTruthy();
    });

    it("starts a new document with its schema before the space's schemas have loaded (deep link)", () => {
      const { component } = setup(documentOf(undefined), { schemas: [] });

      expect(component.documentData._schema).toBe('root1');
    });

    it('starts a new document with the schema name in _schema, not the schema row id', () => {
      const page = { ...rootSchema, id: '0190a3b4-0000-7000-8000-000000000001', name: 'root1' } as Schema;
      const { component } = setup(documentOf(undefined), { schemas: [page, childSchema] });

      expect(component.documentData._schema).toBe('root1');
    });

    it('parses stringified document data', () => {
      const data = JSON.stringify({ _id: 'd1', _schema: 'root1' });
      const { component } = setup(documentOf(data));

      expect(component.documentData).toEqual({ _id: 'd1', _schema: 'root1' });
    });

    it('clones object document data', () => {
      const data = { _id: 'd1', _schema: 'root1' };
      const { component } = setup(documentOf(data));

      expect(component.documentData).toEqual(data);
      expect(component.documentData).not.toBe(data);
    });

    it('generates the document id tree including nested SCHEMA fields', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));

      expect(component.documentIdsTree.get('root-id')).toEqual(['root-id']);
      expect(component.documentIdsTree.get('child-id')).toEqual(['root-id', 'child-id']);
    });

    it('migrates blocks stored with only the legacy schema key, without marking the form dirty', () => {
      const data = JSON.stringify({ _id: 'root-id', schema: 'root1', child: { _id: 'child-id', schema: 'child1' } });
      const { component } = setup(documentOf(data));

      expect(component.documentData).toEqual({ _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } });
      expect(component.isFormDirty).toBe(false);
    });
  });

  describe('isFormDirty', () => {
    it('is false immediately after init', () => {
      const { component } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

      expect(component.isFormDirty).toBe(false);
    });

    it('is true after the document data changes', () => {
      const { component } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

      component.documentData['title'] = 'Changed';

      expect(component.isFormDirty).toBe(true);
    });
  });

  describe('publish / unpublish', () => {
    it('publish() notifies success and updates publishedAt, resetting loading after a delay', async () => {
      vi.useFakeTimers();
      const { component, publish, success } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

      component.publish();

      expect(publish).toHaveBeenCalledWith('space-1', 'doc1');
      expect(success).toHaveBeenCalledWith('Content has been published.');
      expect(component.isPublishLoading()).toBe(true);

      await vi.advanceTimersByTimeAsync(1000);
      expect(component.isPublishLoading()).toBe(false);
    });

    it('publish() notifies an error on failure, and Publish can be pressed again', async () => {
      vi.useFakeTimers();
      const { component, publish, error } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      publish.mockReturnValue(throwError(() => new Error('boom')));

      component.publish();

      expect(error).toHaveBeenCalledWith('Content can not be published.');
      await vi.advanceTimersByTimeAsync(1000);
      expect(component.isPublishLoading()).toBe(false);
    });

    it('unpublish() notifies an error on failure, and the button works again', async () => {
      vi.useFakeTimers();
      const { component, unpublish, error } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      unpublish.mockReturnValue(throwError(() => new Error('boom')));

      component.unpublish();

      expect(error).toHaveBeenCalledWith('Content can not be unpublished.');
      await vi.advanceTimersByTimeAsync(1000);
      expect(component.isPublishLoading()).toBe(false);
    });

    it('unpublish() notifies success and clears publishedAt', () => {
      const { component, unpublish, success } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

      component.unpublish();

      expect(unpublish).toHaveBeenCalledWith('space-1', 'doc1');
      expect(success).toHaveBeenCalledWith('Content has been unpublished.');
      expect(component.documentPublishedAt()).toBeUndefined();
    });
  });

  describe('save', () => {
    it('saves valid content and notifies success', async () => {
      vi.useFakeTimers();
      const { component, updateDocumentData, success } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

      component.save();

      expect(updateDocumentData).toHaveBeenCalled();
      expect(success).toHaveBeenCalledWith('Content has been saved in draft.');
      expect(component.isSaveLoading()).toBe(true);

      await vi.advanceTimersByTimeAsync(1000);
      expect(component.isSaveLoading()).toBe(false);
    });

    it('notifies an error and does not save when content is invalid', () => {
      const requiredField = { name: 'title', kind: SchemaFieldKind.TEXT, required: true } as never;
      const invalidRootSchema: Schema = { id: 'root1', name: 'root1', type: SchemaType.ROOT, fields: [requiredField] } as unknown as Schema;
      const { component, updateDocumentData, error } = setup(documentOf({ _id: 'd1', _schema: 'root1' }), {
        schemas: [invalidRootSchema],
      });

      component.save();

      expect(updateDocumentData).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith('Content is not valid. Please check all fields are filled correctly.');
      expect(component.isSaveLoading()).toBe(false);
    });

    it('leaves out the translations of a field that is no longer translatable', () => {
      const title = { name: 'title', kind: SchemaFieldKind.TEXT, translatable: false };
      const root = { id: 'root1', name: 'root1', type: SchemaType.ROOT, fields: [title] } as unknown as Schema;
      const { component, updateDocumentData } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', title: 'New', title_i18n_de: 'Alt' } as never),
        {
          schemas: [root],
        },
      );
      expect(component.isFormDirty).toBe(false);

      component.save();

      expect(updateDocumentData).toHaveBeenCalledWith('space-1', 'doc1', { _id: 'd1', _schema: 'root1', title: 'New' });
      expect(component.isFormDirty).toBe(false);
    });

    it('keeps a block whose schema was deleted, and says so after the save', () => {
      const { component, updateDocumentData, success, warning } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', child: { _id: 'c1', _schema: 'child1' } }),
        { schemas: [rootSchema] },
      );

      component.save();

      expect(updateDocumentData).toHaveBeenCalledWith('space-1', 'doc1', {
        _id: 'd1',
        _schema: 'root1',
        child: { _id: 'c1', _schema: 'child1' },
      });
      expect(success).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('Saved in draft. 1 value points to deleted content'));
    });

    it('keeps the option values their enum no longer has, and says so after the save', () => {
      const colorRoot = {
        id: 'root1',
        name: 'root1',
        type: SchemaType.ROOT,
        fields: [{ name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', translatable: true }],
      } as unknown as Schema;
      const colors = { id: 'colors', name: 'colors', type: SchemaType.ENUM, values: [{ name: 'Red', value: 'red' }] } as unknown as Schema;
      const { component, updateDocumentData, warning } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', color: 'red', color_i18n_de: 'green' }),
        { schemas: [colorRoot, colors] },
      );

      component.save();

      expect(updateDocumentData).toHaveBeenCalledWith('space-1', 'doc1', {
        _id: 'd1',
        _schema: 'root1',
        color: 'red',
        color_i18n_de: 'green',
      });
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('1 value points to deleted content'));
    });

    it('does not save when a required field holds only something deleted', () => {
      const refRoot = {
        id: 'root1',
        name: 'root1',
        type: SchemaType.ROOT,
        fields: [{ name: 'related', kind: SchemaFieldKind.REFERENCE, required: true }],
      } as unknown as Schema;
      const { component, updateDocumentData, error } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', related: { kind: 'reference', uri: 'gone' } }),
        { schemas: [refRoot], documentIds: ['other'] },
      );

      component.save();

      expect(updateDocumentData).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith('Content is not valid. Please check all fields are filled correctly.');
      expect(component.contentErrors.map(it => [it.fieldName, it.errors])).toEqual([['related', { required: true }]]);
    });

    it('saves, with the warning, when the field that holds something deleted is optional', () => {
      const refRoot = {
        id: 'root1',
        name: 'root1',
        type: SchemaType.ROOT,
        fields: [{ name: 'related', kind: SchemaFieldKind.REFERENCE }],
      } as unknown as Schema;
      const { component, updateDocumentData, warning } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', related: { kind: 'reference', uri: 'gone' } }),
        { schemas: [refRoot], documentIds: ['other'] },
      );

      component.save();

      expect(updateDocumentData).toHaveBeenCalled();
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('1 value points to deleted content'));
    });

    it('removeSelectedBlock() removes the block the form shows and takes the form up to the block that held it', () => {
      const { component } = setup(documentOf({ _id: 'd1', _schema: 'root1', child: { _id: 'c1', _schema: 'gone' } }));
      component.navigateToSchemaForwards({ contentId: 'c1', schemaName: 'gone', fieldName: 'child' });
      expect(component.isSchemaDeleted('gone')).toBe(true);
      expect(component.isSchemaDeleted('child1')).toBe(false);

      component.removeSelectedBlock();

      expect(component.schemaPath().map(it => it.contentId)).toEqual(['d1']);
      expect(component.selectedDocumentData).toBe(component.documentData);
      expect(component.documentData['child']).toBeUndefined();
    });

    it('opens a document whose schema was deleted, to read it', () => {
      const { component } = setup(documentOf({ _id: 'd1', _schema: 'root1', title: 'Hello' }), { schemas: [childSchema] });

      expect(component.formReady()).toBe(true);
      expect(component.isSchemaDeleted(component.selectedDocumentData._schema)).toBe(true);
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['d1']);
    });

    it('keeps every block and says nothing when each field lists its blocks', () => {
      const { component, updateDocumentData, warning } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', child: { _id: 'c1', _schema: 'child1' } }),
      );

      component.save();

      expect(updateDocumentData).toHaveBeenCalledWith('space-1', 'doc1', {
        _id: 'd1',
        _schema: 'root1',
        child: { _id: 'c1', _schema: 'child1' },
      });
      expect(warning).not.toHaveBeenCalled();
    });

    it('says why the server refused a save: a file picked here was deleted meanwhile', () => {
      const { component, updateDocumentData, error } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      const message = "'Cover': the file was deleted meanwhile. Remove it or pick another one, then save again";
      updateDocumentData.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { message } })));

      component.save();

      expect(error).toHaveBeenCalledExactlyOnceWith('Content can not be saved.', { description: message });
    });

    it('notifies an error on a failed save, and Save can be pressed again', async () => {
      vi.useFakeTimers();
      const { component, updateDocumentData, error } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      updateDocumentData.mockReturnValue(throwError(() => new Error('boom')));

      component.save();

      expect(error).toHaveBeenCalledWith('Content can not be saved.');
      // An observable that errors never completes: the spinner must stop on the error too.
      await vi.advanceTimersByTimeAsync(1000);
      expect(component.isSaveLoading()).toBe(false);
    });
  });

  it('back() navigates to the contents list', () => {
    const { component, navigate } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

    component.back();

    expect(navigate).toHaveBeenCalledWith(['features', 'spaces', 'space-1', 'contents']);
  });

  describe('API links', () => {
    it('openPublishedV1InNewTab() opens the link with a temporary token', () => {
      const { component, temporaryToken } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      component.openPublishedV1InNewTab('en');

      expect(temporaryToken).toHaveBeenCalledWith('space-1');
      expect(String(openSpy.mock.calls[0][0])).toContain('token=token1');
      openSpy.mockRestore();
    });

    it('openPublishedV1InNewTab() asks again on every click (a regenerated token is picked up)', () => {
      const { component, temporaryToken } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      component.openPublishedV1InNewTab('en');
      temporaryToken.mockReturnValue(of('token2'));

      component.openPublishedV1InNewTab('en');

      expect(temporaryToken).toHaveBeenCalledTimes(2);
      expect(String(openSpy.mock.calls[1][0])).toContain('token=token2');
      openSpy.mockRestore();
    });

    it('openPublishedV1InNewTab() says when the token could not be read', () => {
      const { component, temporaryToken, error } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      temporaryToken.mockReturnValue(throwError(() => new Error('403')));

      component.openPublishedV1InNewTab('en');

      expect(error).toHaveBeenCalledWith('The link could not be opened');
    });

    it('openDraftV1InNewTab() opens the draft link with it', () => {
      const { component, temporaryToken } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      component.openDraftV1InNewTab('en');

      expect(temporaryToken).toHaveBeenCalledWith('space-1');
      expect(String(openSpy.mock.calls[0][0])).toContain('version=draft');
      openSpy.mockRestore();
    });
  });

  it('exposes every block id of the open document for the preview', () => {
    const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
    const { component } = setup(documentOf(data));

    expect([...component.documentBlockIds()]).toEqual(expect.arrayContaining(['root-id', 'child-id']));
  });

  describe('preview content events', () => {
    // documentId lets a page that renders several documents apply the edit to this one only.
    it('tags input, change and the on-connect update with the edited document id', () => {
      const { component } = setup(documentOf({ _id: 'root-id', _schema: 'root1' }));
      const sendEvent = vi.fn();
      vi.spyOn(component, 'previewComponent').mockReturnValue({
        sendEvent,
        iframeStatus: () => 'connected',
      } as unknown as ContentPreviewComponent);

      component.onFormChange();
      component.onStructureChange();
      component.onPreviewConnected();

      expect(sendEvent.mock.calls.map(([event]) => [event.type, event.documentId])).toEqual([
        ['input', 'doc1'],
        ['change', 'doc1'],
        ['change', 'doc1'],
      ]);
    });

    const linkSchema = { ...rootSchema, fields: [{ name: 'cta', kind: SchemaFieldKind.LINK, translatable: true }] } as unknown as Schema;
    const linked = {
      _id: 'root-id',
      _schema: 'root1',
      cta: { kind: 'link', type: 'content', target: '_self', uri: 'about' },
      cta_i18n_de: { kind: 'link', type: 'content', target: '_self', uri: 'ueber' },
    };

    it('sends what the data points to in the selected locale, read again after a save and for a page that just loaded', () => {
      const { component, resolve } = setup(documentOf(linked), { schemas: [linkSchema], documentIds: ['about', 'ueber'] });
      const about = { id: 'about', fullSlug: 'about' };
      resolve.mockReturnValue(of({ links: { about }, references: {}, assets: {} }));
      const sendEvent = vi.fn();
      vi.spyOn(component, 'previewComponent').mockReturnValue({
        sendEvent,
        iframeStatus: () => 'connected',
      } as unknown as ContentPreviewComponent);

      component.onFormChange();
      component.onFormChange();
      expect(sendEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'input', links: { about }, references: {}, assets: {} }));
      expect(resolve).toHaveBeenCalledExactlyOnceWith('space-1', { locale: 'default', links: ['about'], references: [], assets: [] });

      component.save();
      component.onFormChange();
      expect(resolve).toHaveBeenCalledTimes(2);
      component.onPreviewConnected();
      expect(resolve).toHaveBeenCalledTimes(3);

      component.selectedLocale.set(de);
      component.onFormChange();
      expect(resolve).toHaveBeenLastCalledWith('space-1', { locale: 'de', links: ['ueber'], references: [], assets: [] });
    });

    it('reads nothing while no page is connected', () => {
      const { component, resolve } = setup(documentOf(linked), { schemas: [linkSchema] });
      component.onFormChange();
      vi.spyOn(component, 'previewComponent').mockReturnValue({
        sendEvent: vi.fn(),
        iframeStatus: () => 'loading',
      } as unknown as ContentPreviewComponent);
      component.onFormChange();
      expect(resolve).not.toHaveBeenCalled();
    });
  });

  it('sends the preview its content once the schemas have loaded, never without them (the page would go blank)', () => {
    const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
    const { component, fixture, schemas } = setup(documentOf(data), { schemas: [] });
    const sendEvent = vi.fn();
    (component as unknown as { previewComponent: () => Partial<ContentPreviewComponent> }).previewComponent = () => ({
      sendEvent,
      iframeStatus: signal('connected' as const),
    });

    component.onPreviewConnected();
    expect(sendEvent).not.toHaveBeenCalled();

    schemas.set([rootSchema, childSchema]);
    fixture.detectChanges();
    expect(sendEvent).toHaveBeenCalledExactlyOnceWith({
      type: 'change',
      documentId: 'doc1',
      data,
      links: {},
      references: {},
      assets: {},
    });
  });

  describe('schema path navigation', () => {
    it('onSchemaChange()/navigateToSchemaForwards() pushes the path and selects the child data', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));

      component.onSchemaChange({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });

      expect(component.schemaPath().map(it => it.contentId)).toEqual(['root-id', 'child-id']);
      expect(component.selectedDocumentData).toEqual(data.child);
    });

    it('navigateToSchemaBackwards() to the root restores the root document data', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });

      component.navigateToSchemaBackwards({ contentId: 'root-id', schemaName: 'root1', fieldName: '' });

      expect(component.selectedDocumentData).toEqual(data);
      expect(component.schemaPath()).toHaveLength(1);
    });

    it('tells the preview it entered the root when navigating back to it', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));
      const sendEvent = vi.fn();
      vi.spyOn(component, 'previewComponent').mockReturnValue({
        sendEvent,
        iframeStatus: () => 'connected',
      } as unknown as ContentPreviewComponent);

      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });
      component.navigateToSchemaBackwards({ contentId: 'root-id', schemaName: 'root1', fieldName: '' });

      expect(sendEvent.mock.calls.map(([event]) => event)).toEqual([
        { type: 'enterSchema', id: 'child-id', schema: 'child1' },
        { type: 'enterSchema', id: 'root-id', schema: 'root1', root: true },
      ]);
    });

    it('tells the preview it entered the root when navigating back falls back to it', () => {
      const data = { _id: 'root-id', _schema: 'root1', children: [{ _id: 'child-id', _schema: 'child1' }] };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'children' });
      const sendEvent = vi.fn();
      vi.spyOn(component, 'previewComponent').mockReturnValue({
        sendEvent,
        iframeStatus: () => 'connected',
      } as unknown as ContentPreviewComponent);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      component.documentData['children'] = [];

      component.navigateToSchemaBackwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'children' });

      expect(sendEvent).toHaveBeenCalledWith({ type: 'enterSchema', id: 'root-id', schema: 'root1', root: true });
      warnSpy.mockRestore();
    });

    it('navigateToSchemaForwards() aborts and leaves state unchanged when the array target is not found', () => {
      const data = { _id: 'root-id', _schema: 'root1', children: [{ _id: 'child-id', _schema: 'child1' }] };
      const { component } = setup(documentOf(data));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      component.navigateToSchemaForwards({ contentId: 'missing-id', schemaName: 'child1', fieldName: 'children' });

      expect(component.selectedDocumentData).toEqual(data);
      expect(component.schemaPath()).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('navigateToSchemaBackwards() falls back to root and warns when an intermediate array node is not found', () => {
      const data = { _id: 'root-id', _schema: 'root1', children: [{ _id: 'child-id', _schema: 'child1' }] };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'children' });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      // Remove the item from documentData so the backwards traversal can no longer find 'child-id'
      component.documentData['children'] = [];

      component.navigateToSchemaBackwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'children' });

      expect(component.selectedDocumentData).toEqual(component.documentData);
      expect(component.schemaPath()).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('navigateToSchemaBackwards() to a middle breadcrumb selects that level, not the current deepest level', () => {
      const data = {
        _id: 'root-id',
        _schema: 'root1',
        child: {
          _id: 'child-id',
          _schema: 'child1',
          grandchild: { _id: 'grandchild-id', _schema: 'grandchild1' },
        },
      };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });
      component.navigateToSchemaForwards({ contentId: 'grandchild-id', schemaName: 'grandchild1', fieldName: 'grandchild' });
      expect(component.selectedDocumentData).toEqual(data.child.grandchild);

      component.navigateToSchemaBackwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });

      expect(component.selectedDocumentData).toEqual(data.child);
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['root-id', 'child-id']);
    });

    it('navigateToSchemaForwards() selects the matching item out of an array field', () => {
      const data = {
        _id: 'root-id',
        _schema: 'root1',
        children: [
          { _id: 'child-a', _schema: 'child1' },
          { _id: 'child-b', _schema: 'child1' },
        ],
      };
      const { component } = setup(documentOf(data));

      component.navigateToSchemaForwards({ contentId: 'child-b', schemaName: 'child1', fieldName: 'children' });

      expect(component.selectedDocumentData).toEqual(data.children[1]);
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['root-id', 'child-b']);
    });

    it('navigateToSchemaBackwards() to a middle breadcrumb through a mix of single and array fields selects that level', () => {
      const data = {
        _id: 'root-id',
        _schema: 'root1',
        child: {
          _id: 'child-id',
          _schema: 'child1',
          grandchildren: [
            { _id: 'grandchild-a', _schema: 'grandchild1' },
            { _id: 'grandchild-b', _schema: 'grandchild1' },
          ],
        },
      };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });
      component.navigateToSchemaForwards({ contentId: 'grandchild-b', schemaName: 'grandchild1', fieldName: 'grandchildren' });
      expect(component.selectedDocumentData).toEqual(data.child.grandchildren[1]);

      component.navigateToSchemaBackwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });

      expect(component.selectedDocumentData).toEqual(data.child);
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['root-id', 'child-id']);
    });

    it('navigateToSchemaBackwards() to the root from a 3-level-deep path truncates the whole path', () => {
      const data = {
        _id: 'root-id',
        _schema: 'root1',
        child: {
          _id: 'child-id',
          _schema: 'child1',
          grandchild: { _id: 'grandchild-id', _schema: 'grandchild1' },
        },
      };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });
      component.navigateToSchemaForwards({ contentId: 'grandchild-id', schemaName: 'grandchild1', fieldName: 'grandchild' });

      component.navigateToSchemaBackwards({ contentId: 'root-id', schemaName: 'root1', fieldName: '' });

      expect(component.selectedDocumentData).toEqual(data);
      expect(component.schemaPath()).toHaveLength(1);
    });

    it('navigateToSchemaBackwards() clicking the current deepest breadcrumb is a no-op', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));
      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });

      component.navigateToSchemaBackwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });

      expect(component.selectedDocumentData).toEqual(data.child);
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['root-id', 'child-id']);
    });
  });

  it('captureKeyboard() saves and prevents default on Ctrl/Cmd+S', () => {
    const { component, isActionSave, updateDocumentData } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
    isActionSave.mockReturnValue(true);
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

    component.captureKeyboard(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(updateDocumentData).toHaveBeenCalled();
  });

  it('captureKeyboard() does nothing for other key combinations', () => {
    const { component, updateDocumentData } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

    component.captureKeyboard(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(updateDocumentData).not.toHaveBeenCalled();
  });

  describe('for a viewer', () => {
    it('sends nothing on Ctrl/Cmd+S, and keeps the browser from saving the page', () => {
      const { component, isActionSave, updateDocumentData } = setup(documentOf({ _id: 'd1', _schema: 'root1' }), { role: 'viewer' });
      isActionSave.mockReturnValue(true);
      const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

      component.captureKeyboard(event);

      expect(event.preventDefault).toHaveBeenCalled();
      expect(updateDocumentData).not.toHaveBeenCalled();
      expect(component.isSaveLoading()).toBe(false);
    });

    it('opens blocks, telling the page to show no toolbar on them, and changes nothing on a block action', () => {
      const { component } = setup(documentOf({ _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } }), {
        role: 'viewer',
      });
      const sendEvent = vi.fn();
      vi.spyOn(component, 'previewComponent').mockReturnValue({
        sendEvent,
        iframeStatus: () => 'connected',
      } as unknown as ContentPreviewComponent);

      component.navigateToSchemaForwards({ contentId: 'child-id', schemaName: 'child1', fieldName: 'child' });
      expect(sendEvent).toHaveBeenLastCalledWith({ type: 'enterSchema', id: 'child-id', schema: 'child1', readOnly: true });

      component.onPreviewBlockAction({ id: 'child-id', action: 'remove' });

      expect(component.documentData['child']).toEqual({ _id: 'child-id', _schema: 'child1' });
      expect(component.isFormDirty).toBe(false);
    });
  });

  describe('preview block actions', () => {
    const listSchema: Schema = {
      id: 'root1',
      name: 'root1',
      type: SchemaType.ROOT,
      fields: [{ name: 'children', kind: SchemaFieldKind.SCHEMAS, schemas: ['child1'] } as never],
    } as unknown as Schema;
    const children = () => [
      { _id: 'a', _schema: 'child1' },
      { _id: 'b', _schema: 'child1' },
      { _id: 'c', _schema: 'child1' },
    ];

    function setupList(list = listSchema, child: Schema = childSchema) {
      const result = setup(documentOf({ _id: 'root-id', _schema: 'root1', children: children() }), { schemas: [list, child] });
      const sendEvent = vi.fn();
      vi.spyOn(result.component, 'previewComponent').mockReturnValue({
        sendEvent,
        iframeStatus: () => 'connected',
      } as unknown as ContentPreviewComponent);
      const select = (id: string) =>
        result.component.navigateToSchemaForwards({ contentId: id, schemaName: 'child1', fieldName: 'children' });
      const ids = () => (result.component.documentData['children'] as { _id: string }[] | undefined)?.map(it => it._id);
      return { ...result, sendEvent, select, ids };
    }

    it('moves the selected block, keeps it selected and updates the preview', () => {
      const { component, sendEvent, select, ids } = setupList();
      select('a');
      sendEvent.mockClear();

      component.onPreviewBlockAction({ id: 'a', action: 'moveDown' });

      expect(ids()).toEqual(['b', 'a', 'c']);
      expect(component.schemaPath().at(-1)?.contentId).toBe('a');
      expect(component.isFormDirty).toBe(true);
      // Only the new document: the page keeps the block selected and reads its new position from it.
      expect(sendEvent.mock.calls.map(([event]) => event.type)).toEqual(['change']);
      expect(sendEvent.mock.calls[0][0].data.children.map((it: { _id: string }) => it._id)).toEqual(['b', 'a', 'c']);
    });

    it('duplicates the selected block right after it, with new ids', () => {
      const { component, select, ids } = setupList();
      select('b');

      component.onPreviewBlockAction({ id: 'b', action: 'duplicate' });

      const after = ids()!;
      expect(after).toHaveLength(4);
      expect(after[1]).toBe('b');
      expect(after[2]).not.toBe('b');
      expect(component.documentBlockIds().has(after[2])).toBe(true);
    });

    it('says why a block of a deprecated field gets no copy; it can still be moved and removed', () => {
      const deprecating = {
        ...listSchema,
        fields: [{ ...(listSchema as unknown as { fields: object[] }).fields[0], deprecated: true }],
      } as unknown as Schema;
      const { component, warning, select, ids } = setupList(deprecating);
      select('b');

      component.onPreviewBlockAction({ id: 'b', action: 'duplicate' });

      expect(ids()).toEqual(['a', 'b', 'c']);
      expect(component.isFormDirty).toBe(false);
      expect(warning).toHaveBeenCalledWith('Block can not be duplicated: its field is deprecated.');

      component.onPreviewBlockAction({ id: 'b', action: 'moveUp' });
      expect(ids()).toEqual(['b', 'a', 'c']);
    });

    it('says why a block of a deprecated schema gets no copy', () => {
      const { component, warning, select, ids } = setupList(listSchema, { ...childSchema, deprecated: true } as Schema);
      select('b');

      component.onPreviewBlockAction({ id: 'b', action: 'duplicate' });

      expect(ids()).toEqual(['a', 'b', 'c']);
      expect(warning).toHaveBeenCalledWith('Block can not be duplicated: its schema is deprecated.');
    });

    it('removes the selected block and selects the block that held it', () => {
      const { component, sendEvent, select, ids } = setupList();
      select('b');
      sendEvent.mockClear();

      component.onPreviewBlockAction({ id: 'b', action: 'remove' });

      expect(ids()).toEqual(['a', 'c']);
      expect(component.schemaPath()).toHaveLength(1);
      expect(component.selectedDocumentData).toBe(component.documentData);
      expect(sendEvent).toHaveBeenLastCalledWith({ type: 'enterSchema', id: 'root-id', schema: 'root1', root: true });
    });

    it('ignores actions for a block that is not selected, or that the block does not allow', () => {
      const { component, select, ids } = setupList();
      select('a');

      component.onPreviewBlockAction({ id: 'b', action: 'remove' });
      component.onPreviewBlockAction({ id: 'a', action: 'moveUp' });

      expect(ids()).toEqual(['a', 'b', 'c']);
      expect(component.isFormDirty).toBe(false);
    });
  });

  describe('preview schema hover/leave', () => {
    it('onPreviewSchemaHover() tracks the hover path and field', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));

      component.onPreviewSchemaHover({ id: 'child-id', field: 'title' });

      expect(component.hoverSchemaPath()).toEqual(['root-id', 'child-id']);
      expect(component.hoverSchemaField()).toBe('title');
    });

    it("finds the nested blocks when the space's schemas load after the document (deep link)", () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component, fixture, schemas } = setup(documentOf(data), { schemas: [] });

      schemas.set([rootSchema, childSchema]);
      fixture.detectChanges();
      component.onPreviewSchemaHover({ id: 'child-id' });

      expect(component.hoverSchemaPath()).toEqual(['root-id', 'child-id']);
      expect([...component.documentBlockIds()]).toEqual(['root-id', 'child-id']);
      component.onPreviewSchemaSelect({ id: 'child-id', schema: 'child1' });
      expect(component.schemaPath().map(it => it.contentId)).toEqual(['root-id', 'child-id']);
    });

    it('onPreviewSchemaLeave() clears the hover path and field', () => {
      const data = { _id: 'root-id', _schema: 'root1', child: { _id: 'child-id', _schema: 'child1' } };
      const { component } = setup(documentOf(data));
      component.onPreviewSchemaHover({ id: 'child-id', field: 'title' });

      component.onPreviewSchemaLeave();

      expect(component.hoverSchemaPath()).toBeUndefined();
      expect(component.hoverSchemaField()).toBeUndefined();
    });
  });

  it('copiedSlug()/copiedFullSlug() notify success', () => {
    const { component, success } = setup(documentOf({ _id: 'd1', _schema: 'root1' }));

    component.copiedSlug();
    component.copiedFullSlug();

    expect(success).toHaveBeenNthCalledWith(1, 'Slug copied to clipboard.');
    expect(success).toHaveBeenNthCalledWith(2, 'Full Slug copied to clipboard.');
  });

  /**
   * Whole-document translation runs against the in-memory document, so these assert the round
   * trip: collect from `documentData`, send one batch, write the results back. Nothing here
   * reaches the server - that only happens when the author presses Save.
   */
  describe('openTranslateLocaleDialog', () => {
    const translatableSchema = {
      id: 'root1',
      name: 'root1',
      type: SchemaType.ROOT,
      fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true } as never],
    } as unknown as Schema;

    function translatableSetup() {
      return setup(documentOf({ _id: 'd1', _schema: 'root1', title: 'Hello' }), { schemas: [translatableSchema] });
    }

    /** What the author chose in the dialog; the second dialog opened is the progress. */
    const close = vi.fn();
    const answer = (open: ReturnType<typeof vi.fn>, closed$: unknown) => {
      close.mockClear();
      open.mockReturnValueOnce({ closed$ }).mockReturnValueOnce({ close });
    };
    const german = { sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false };

    // The dialog preselects the locale the document is open in as the translation target and marks
    // it in both lists, so it has to be told which one that is.
    it('tells the dialog which locale the document is open in', () => {
      const { component, open } = translatableSetup();
      open.mockReturnValue({ closed$: of(undefined) });
      component.selectedLocale.set(de);

      component.openTranslateLocaleDialog();

      expect(open.mock.calls[0][1].context).toMatchObject({ mode: 'review', selectedLocale: 'de', defaultLocale: en });
    });

    it('sends the collected fields and applies the results to the document', () => {
      const { component, open, translateInSteps, success } = translatableSetup();
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false }));
      translateInSteps.mockImplementation((_spaceId: string, data: { items: { id: string }[] }) =>
        of({ items: data.items.map(it => ({ id: it.id, content: 'Hallo' })), failed: [], done: 1 }),
      );

      component.openTranslateLocaleDialog();

      expect(translateInSteps).toHaveBeenCalledTimes(1);
      expect(translateInSteps.mock.calls[0][1]).toMatchObject({
        // `default` is the space's default locale, so the provider is told the real language
        // rather than being left to auto-detect it.
        sourceLocale: 'en',
        targetLocale: 'de',
        items: [{ content: 'Hello', format: 'text' }],
      });
      expect(component.documentData['title_i18n_de']).toBe('Hallo');
      expect(success).toHaveBeenCalledWith('Translated 1 fields. Review them and press Save.');
    });

    // Translating *into* the default locale asks the provider for the language of the default locale, and the
    // result belongs under the bare field name. Sending `default` would be rejected as a language.
    it('resolves the default locale to the language of the default locale in both directions', () => {
      const { component, open, translateInSteps } = setup(documentOf({ _id: 'd1', _schema: 'root1', title_i18n_de: 'Hallo' }), {
        schemas: [translatableSchema],
      });
      answer(open, of({ sourceLocale: 'de', targetLocale: CONTENT_DEFAULT_LOCALE.id, overwrite: false }));
      translateInSteps.mockImplementation((_spaceId: string, data: { items: { id: string }[] }) =>
        of({ items: data.items.map(it => ({ id: it.id, content: 'Hello' })), failed: [], done: 1 }),
      );

      component.openTranslateLocaleDialog();

      expect(translateInSteps.mock.calls[0][1]).toMatchObject({ sourceLocale: 'de', targetLocale: 'en' });
      expect(component.documentData['title']).toBe('Hello');
      expect(component.documentData['title_i18n_default']).toBeUndefined();
    });

    it('rebuilds the form so the applied values are visible', () => {
      const { component, open, translateInSteps } = translatableSetup();
      const before = component.formRefresh();
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false }));
      translateInSteps.mockImplementation((_spaceId: string, data: { items: { id: string }[] }) =>
        of({ items: data.items.map(it => ({ id: it.id, content: 'Hallo' })), failed: [], done: 1 }),
      );

      component.openTranslateLocaleDialog();

      expect(component.formRefresh()).toBe(before + 1);
    });

    it('passes the overwrite choice through to collection', () => {
      const { component, open, translateInSteps } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', title: 'Hello', title_i18n_de: 'Hallo' }),
        { schemas: [translatableSchema] },
      );
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: true }));
      translateInSteps.mockImplementation((_spaceId: string, data: { items: { id: string }[] }) =>
        of({ items: data.items.map(it => ({ id: it.id, content: 'Neu' })), failed: [], done: 1 }),
      );

      component.openTranslateLocaleDialog();

      expect(component.documentData['title_i18n_de']).toBe('Neu');
    });

    it('does not call the provider when every target is already translated', () => {
      const { component, open, translateInSteps, info } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', title: 'Hello', title_i18n_de: 'Hallo' }),
        { schemas: [translatableSchema] },
      );
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false }));

      component.openTranslateLocaleDialog();

      expect(translateInSteps).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith('Nothing to translate: every English (Default) text already has a German translation.');
    });

    // A number or a color per locale is set by hand: "already translated" would be wrong.
    it('says the document has no text when only other kinds of fields are translatable', () => {
      const { component, open, translateInSteps, info } = setup(documentOf({ _id: 'd1', _schema: 'root1', price: 5 }), {
        schemas: [
          { ...translatableSchema, fields: [{ name: 'price', kind: SchemaFieldKind.NUMBER, translatable: true } as never] } as Schema,
        ],
      });
      answer(open, of(german));

      component.openTranslateLocaleDialog();

      expect(translateInSteps).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith('Nothing to translate: the document has no English (Default) text.');
    });

    it('reports partial failures rather than swallowing them', () => {
      const { component, open, translateInSteps, error } = translatableSetup();
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false }));
      translateInSteps.mockReturnValue(of({ items: [], failed: [{ id: 'd1.title', reason: 'too large' }], done: 1 }));

      component.openTranslateLocaleDialog();

      expect(error).toHaveBeenCalledWith('Translated 0 of 1 fields. 1 could not be translated.');
    });

    it('notifies an error on failure, leaving the document untouched', () => {
      const { component, open, translateInSteps, error } = translatableSetup();
      translateInSteps.mockReturnValue(of({ items: [], failed: [], done: 0, error: new Error('boom') }));
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false }));

      component.openTranslateLocaleDialog();

      expect(error).toHaveBeenCalledWith('Locale Translate failed.');
      expect(component.documentData['title_i18n_de']).toBeUndefined();
    });

    it('explains that translation is not configured on a 412', () => {
      const { component, open, translateInSteps, error } = translatableSetup();
      translateInSteps.mockReturnValue(
        of({ items: [], failed: [], done: 0, error: new HttpErrorResponse({ status: 412, error: { message: 'not configured' } }) }),
      );
      answer(open, of({ sourceLocale: CONTENT_DEFAULT_LOCALE.id, targetLocale: 'de', overwrite: false }));

      component.openTranslateLocaleDialog();

      expect(error).toHaveBeenCalledWith(TRANSLATE_NOT_CONFIGURED);
    });

    it('shows the progress and keeps Ctrl+S from saving until the last step, then closes it', () => {
      const { component, open, translateInSteps, isActionSave, updateDocumentData } = translatableSetup();
      isActionSave.mockReturnValue(true);
      const steps = new Subject<TranslateStepsResult>();
      translateInSteps.mockReturnValue(steps);
      answer(open, of(german));
      component.openTranslateLocaleDialog();
      const { context, disableClose } = open.mock.calls[1][1];
      expect(disableClose).toBe(true);
      expect([context.done(), context.total]).toEqual([0, 1]);

      const [{ id }] = translateInSteps.mock.calls[0][1].items;
      steps.next({ items: [{ id, content: 'Hallo' }], failed: [], done: 1 });
      expect(context.done()).toBe(1);
      expect(component.documentData['title_i18n_de']).toBeUndefined();
      component.captureKeyboard(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
      expect(updateDocumentData).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();

      steps.complete();
      expect(component.documentData['title_i18n_de']).toBe('Hallo');
      expect(close).toHaveBeenCalled();
    });

    it('fills in what was translated before a failure, and says why it stopped', () => {
      const { component, open, translateInSteps, error } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', title: 'Hello', subtitle: 'World' }),
        {
          schemas: [
            {
              ...translatableSchema,
              fields: ['title', 'subtitle'].map(name => ({ name, kind: SchemaFieldKind.TEXT, translatable: true }) as never),
            } as Schema,
          ],
        },
      );
      const reason = new HttpErrorResponse({ status: 424, error: { message: 'Machine translation is unavailable.' } });
      translateInSteps.mockImplementation((_spaceId: string, data: { items: { id: string }[] }) =>
        of({ items: [{ id: data.items[0].id, content: 'Hallo' }], failed: [], done: 1, error: reason }),
      );
      answer(open, of(german));

      component.openTranslateLocaleDialog();

      expect(component.documentData['title_i18n_de']).toBe('Hallo');
      expect(error).toHaveBeenCalledWith('Translated 1 of 2 fields. Locale Translate failed: Machine translation is unavailable.');
    });

    it.each([
      [false, 'Translated 1 of 2 fields. Review them and press Save. Run it again for the rest.'],
      // Again with overwrite would start over, not do the rest.
      [true, 'Translated 1 of 2 fields. Review them and press Save.'],
    ])('after Cancel, says what is translated and how to go on (overwrite: %s)', (overwrite, message) => {
      const { component, open, translateInSteps, info } = setup(
        documentOf({ _id: 'd1', _schema: 'root1', title: 'Hello', subtitle: 'World' }),
        {
          schemas: [
            {
              ...translatableSchema,
              fields: ['title', 'subtitle'].map(name => ({ name, kind: SchemaFieldKind.TEXT, translatable: true }) as never),
            } as Schema,
          ],
        },
      );
      const steps = new Subject<TranslateStepsResult>();
      translateInSteps.mockReturnValue(steps);
      answer(open, of({ ...german, overwrite }));
      component.openTranslateLocaleDialog();
      open.mock.calls[1][1].context.cancel();
      steps.next({ items: [{ id: translateInSteps.mock.calls[0][1].items[0].id, content: 'Hallo' }], failed: [], done: 1 });
      steps.complete();

      expect(info).toHaveBeenCalledWith(message);
    });

    it('Cancel stops the steps; nothing translated leaves the document as it was', () => {
      const { component, open, translateInSteps, info } = translatableSetup();
      const steps = new Subject<TranslateStepsResult>();
      translateInSteps.mockReturnValue(steps);
      answer(open, of(german));
      component.openTranslateLocaleDialog();
      const cancelled = translateInSteps.mock.calls[0][2] as () => boolean;
      expect(cancelled()).toBe(false);

      open.mock.calls[1][1].context.cancel();
      expect(cancelled()).toBe(true);
      steps.complete();

      expect(info).toHaveBeenCalledWith('Translate Locale cancelled.');
      expect(component.documentData['title_i18n_de']).toBeUndefined();
    });
  });
});
