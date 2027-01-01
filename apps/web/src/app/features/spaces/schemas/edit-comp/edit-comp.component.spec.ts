import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Schema, SchemaFieldKind, SchemaType, SchemaUpdate, storedSettings } from '@localess/shared';
import { NotificationService } from '@core/services/notification.service';
import { PlatformService } from '@core/services/platform.service';
import { SchemaService } from '@core/services/schema.service';
import { SpaceStore } from '@core/stores/space.store';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { BehaviorSubject, filter, NEVER, Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { LossDialogResult } from '../loss-dialog';
import { EditCompComponent } from './edit-comp.component';

function rootSchema(overrides: Partial<Schema> = {}): Schema {
  return {
    id: 'root1',
    name: 'root1',
    type: SchemaType.ROOT,
    displayName: 'Root',
    fields: [],
    ...overrides,
  } as unknown as Schema;
}

/** The label input as the template passes it: Enter calls addLabel(input). */
function labelInput(value: string): HTMLInputElement {
  const input = document.createElement('input');
  input.value = value;
  return input;
}

describe('EditCompComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(entity: Schema, allSchemas: Schema[] = [], isActionSave = false, entity$?: Observable<Schema>, losses = () => of([])) {
    const schemas = signal(allSchemas);
    const findOne = vi.fn().mockReturnValue(entity$ ?? of(entity));
    const update = vi.fn().mockReturnValue(of(entity));
    const findLosses = vi.fn().mockImplementation(losses);
    const findDeprecations = vi.fn().mockReturnValue(of([]));
    const answer = new Subject<LossDialogResult | undefined>();
    const open = vi.fn().mockReturnValue({ closed$: answer });
    const success = vi.fn();
    const error = vi.fn();
    const navigate = vi.fn();

    TestBed.overrideComponent(EditCompComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: SchemaService, useValue: { findOne, update, findLosses, findDeprecations } },
        { provide: SpaceStore, useValue: { schemas, schemasLoaded: signal(true) } },
        { provide: NotificationService, useValue: { success, error } },
        { provide: PlatformService, useValue: { isActionSave: vi.fn().mockReturnValue(isActionSave) } },
        { provide: Router, useValue: { navigate } },
        { provide: HlmDialogService, useValue: { open } },
      ],
    });
    const fixture = TestBed.createComponent(EditCompComponent);
    fixture.componentRef.setInput('spaceId', 'space-1');
    fixture.componentRef.setInput('schemaId', 'root1');
    fixture.detectChanges();
    return {
      fixture,
      component: fixture.componentInstance,
      findLosses,
      findDeprecations,
      open,
      answer,
      update,
      findOne,
      schemas,
      success,
      error,
      navigate,
    };
  }

  it('loads the schema and populates the form on init', () => {
    const { component } = setup(rootSchema({ displayName: 'Root' }));

    expect(component.entity?.id).toBe('root1');
    expect(component.form.value['displayName']).toBe('Root');
    expect(component.isLoading()).toBe(false);
  });

  it('populates one field group per existing field', () => {
    const { component } = setup(rootSchema({ fields: [{ name: 'title', kind: SchemaFieldKind.TEXT } as never] }));

    expect(component.fields.length).toBe(1);
    expect(component.fieldControlAt(0, 'name')?.value).toBe('title');
  });

  it('keeps unsaved edits when another schema of the space changes (live), but takes the new schema list', () => {
    const { component, schemas } = setup(rootSchema({ fields: [{ name: 'title', kind: SchemaFieldKind.TEXT }] }));
    component.addField();

    const other = rootSchema({ id: 'other', name: 'other' });
    schemas.set([other]);
    TestBed.tick();

    expect(component.fields.length).toBe(2);
    expect(component.isFormDirty).toBe(true);
    expect(component.schemas).toEqual([other]);
  });

  it('save() marks the form saved and shows the schema the server answered, without reading it again', () => {
    const { component, findOne } = setup(rootSchema({ fields: [{ name: 'title', kind: SchemaFieldKind.TEXT }] }));
    component.addField();
    findOne.mockClear();

    component.save();

    expect(findOne).not.toHaveBeenCalled();
    expect(component.isFormDirty).toBe(false);
    expect(component.fields.length).toBe(1);
  });

  it('save() keeps edits made while the request is in flight: still dirty, not reloaded over', () => {
    const { component, update, findOne } = setup(rootSchema({ fields: [{ name: 'title', kind: SchemaFieldKind.TEXT }] }));
    const answer = new Subject<Schema>();
    update.mockReturnValue(answer);
    component.form.controls['displayName'].setValue('Sent');
    component.form.markAsDirty();
    findOne.mockClear();

    component.save();
    component.form.controls['displayName'].setValue('Typed while saving');
    answer.next(rootSchema({ displayName: 'Sent' }));
    answer.complete();

    expect(update.mock.calls[0][2]).toMatchObject({ displayName: 'Sent' });
    expect(component.form.controls['displayName'].value).toBe('Typed while saving');
    expect(component.isFormDirty).toBe(true);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('ignores a live answer older than the version just saved (a refetch that started before Save)', () => {
    const v1 = rootSchema({ updatedAt: '2026-01-01T10:00:00.000Z' });
    const live = new BehaviorSubject<Schema>(v1);
    const { component, findOne } = setup(v1, [], false, live);
    // The reload after Save has not answered yet.
    findOne.mockReturnValue(NEVER);
    component.addLabel(labelInput('marketing'));

    component.save();
    // The stale answer: the schema as it was before the Save (no labels).
    live.next(rootSchema({ updatedAt: '2026-01-01T10:00:00.000Z' }));

    expect(component.form.value['labels']).toEqual(['marketing']);
    // A newer version is taken.
    const v2 = rootSchema({ updatedAt: '2026-01-01T10:00:05.000Z', labels: ['marketing'] });
    live.next(v2);
    expect(component.entity).toBe(v2);
    expect(component.form.value['labels']).toEqual(['marketing']);
  });

  it('addField() pushes a new TEXT field by default and selects it', () => {
    const { component } = setup(rootSchema());

    component.addField();

    expect(component.fields.length).toBe(1);
    expect(component.fieldControlAt(0, 'kind')?.value).toBe(SchemaFieldKind.TEXT);
    expect(component.selectedFieldIdx()).toBe(0);
    expect(component.isFormDirty).toBe(true);
  });

  it('keeps the settings of a stored DATETIME field (it was read as a new text field)', () => {
    const { component } = setup(rootSchema());
    component.addField({ name: 'starts', kind: SchemaFieldKind.DATETIME, translatable: true, minDate: '2026-01-01T09:00' });

    expect(component.fields.at(-1)?.value).toMatchObject({ kind: 'datetime', translatable: true, minDate: '2026-01-01T09:00' });
    expect(component.fields.at(-1)?.value).not.toHaveProperty('minLength');
  });

  it('save() sends no limit for a date that was emptied', () => {
    const day = { name: 'day', kind: SchemaFieldKind.DATE, minDate: '2026-01-01', maxDate: '2026-12-31' } as const;
    const { component, update } = setup(rootSchema({ fields: [{ ...day }] }));
    component.fieldControlAt(0, 'minDate')?.setValue('');

    component.save();

    const [field] = update.mock.calls[0][2].fields;
    expect(field).toMatchObject({ name: 'day', maxDate: '2026-12-31' });
    expect(field.minDate).toBeUndefined();
  });

  it('addField() adds kind-specific controls for an OPTION field', () => {
    const { component } = setup(rootSchema());

    component.addField({ name: 'opt', kind: SchemaFieldKind.OPTION, source: 'my-enum' } as never);

    expect(component.fieldControlAt(0, 'source')?.value).toBe('my-enum');
    expect(component.fieldControlAt(0, 'translatable')).toBeDefined();
  });

  it('addField() adds a schemas control for a SCHEMA field', () => {
    const { component } = setup(rootSchema());

    component.addField({ name: 'ref', kind: SchemaFieldKind.SCHEMA, schemas: ['other'] } as never);

    expect(component.fieldControlAt(0, 'schemas')?.value).toEqual(['other']);
  });

  it('removeComponent() removes the field at the given index', () => {
    const { component } = setup(rootSchema());
    component.addField({ name: 'a', kind: SchemaFieldKind.TEXT } as never);
    component.addField({ name: 'b', kind: SchemaFieldKind.TEXT } as never);
    const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as MouseEvent;

    component.removeComponent(event, 0);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(component.fields.length).toBe(1);
    expect(component.fieldControlAt(0, 'name')?.value).toBe('b');
  });

  it('refuses a new field name that a loaded field already has', () => {
    const { component } = setup(rootSchema({ fields: [{ name: 'title', kind: SchemaFieldKind.TEXT } as never] }));

    component.newFieldName.setValue('title');

    expect(component.newFieldName.errors).toEqual({ reservedName: true });
  });

  it("removeComponent() frees the removed field's name, not another one", () => {
    const { component } = setup(rootSchema());
    component.addField({ name: 'alpha', kind: SchemaFieldKind.TEXT } as never);
    component.addField({ name: 'beta', kind: SchemaFieldKind.TEXT } as never);
    const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as MouseEvent;
    // Reordered: beta first, so the field's index is no longer its name's.
    component.fieldDropDrop({ previousIndex: 1, currentIndex: 0 } as never);

    component.removeComponent(event, 0);

    component.newFieldName.setValue('alpha');
    expect(component.newFieldName.errors).toEqual({ reservedName: true });
    component.newFieldName.setValue('beta');
    expect(component.newFieldName.errors).toBeNull();
  });

  it('removeComponent() clears the preview field when it removes that field', () => {
    const { component } = setup(
      rootSchema({
        previewField: 'title',
        fields: [
          { name: 'title', kind: SchemaFieldKind.TEXT },
          { name: 'body', kind: SchemaFieldKind.TEXT },
        ] as never,
      } as never),
    );
    const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as MouseEvent;

    component.removeComponent(event, 1);
    expect(component.form.value['previewField']).toBe('title');
    component.removeComponent(event, 0);
    expect(component.form.value['previewField']).toBeUndefined();
  });

  it("save() shows the server's reason when it refuses the fields", () => {
    const { component, update, error } = setup(rootSchema());
    const message = "Schema 'root1' is not valid: field 'title' is defined more than once";
    update.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { message } })));

    component.save();

    expect(error).toHaveBeenCalledWith('Schema can not be updated.', { description: message });
  });

  it('save() shows the first issue when the server refuses the body (a validation list)', () => {
    const { component, update, error } = setup(rootSchema());
    const message = ['fields.0.name: Invalid string: must match pattern', 'fields.1.kind: Invalid option'];
    update.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { message } })));

    component.save();

    expect(error).toHaveBeenCalledWith('Schema can not be updated.', { description: message[0] });
  });

  it('selectComponent() sets the selected field index', () => {
    const { component } = setup(rootSchema());

    component.selectComponent(2);

    expect(component.selectedFieldIdx()).toBe(2);
  });

  it('fieldDropDrop() reorders fields and marks the form dirty', () => {
    const { component } = setup(rootSchema());
    component.addField({ name: 'a', kind: SchemaFieldKind.TEXT } as never);
    component.addField({ name: 'b', kind: SchemaFieldKind.TEXT } as never);

    component.fieldDropDrop({ previousIndex: 0, currentIndex: 1 } as never);

    expect(component.fieldControlAt(0, 'name')?.value).toBe('b');
    expect(component.fieldControlAt(1, 'name')?.value).toBe('a');
  });

  it('fieldDropDrop() no-ops when the index is unchanged', () => {
    const { component } = setup(rootSchema());
    component.addField({ name: 'a', kind: SchemaFieldKind.TEXT } as never);

    component.fieldDropDrop({ previousIndex: 0, currentIndex: 0 } as never);

    expect(component.fieldControlAt(0, 'name')?.value).toBe('a');
  });

  it('addLabel()/removeLabel() manage the labels array', () => {
    const { component } = setup(rootSchema());

    component.addLabel(labelInput('one'));
    component.addLabel(labelInput('two'));
    expect(component.form.value['labels']).toEqual(['one', 'two']);

    component.removeLabel('one');
    expect(component.form.value['labels']).toEqual(['two']);
  });

  it('addLabel() ignores an empty value', () => {
    const { component } = setup(rootSchema());

    component.addLabel(labelInput(''));

    expect(component.form.value['labels']).toBeNull();
  });

  it('addLabel() refuses a duplicate or invalid label, keeps the text, and marks the form dirty when it adds', () => {
    const { component } = setup(rootSchema());
    component.addLabel(labelInput('ui'));
    expect(component.form.dirty).toBe(true);

    for (const value of ['ui', 'has space', 'x']) {
      const input = labelInput(value);
      component.addLabel(input);
      expect(component.labelError()).toBeDefined();
      expect(input.value).toBe(value);
    }
    expect(component.form.value['labels']).toEqual(['ui']);
  });

  it('captureKeyboard() saves and prevents default on Ctrl/Cmd+S', () => {
    const { component, update } = setup(rootSchema(), [], true);
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

    component.captureKeyboard(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(update).toHaveBeenCalled();
  });

  it('captureKeyboard() does nothing for other key combinations', () => {
    const { component, update } = setup(rootSchema(), [], false);
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

    component.captureKeyboard(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('save() updates the component and notifies success, resetting the loading flag after a delay', async () => {
    vi.useFakeTimers();
    const { component, update, success } = setup(rootSchema());

    component.save();

    const settings: SchemaUpdate = storedSettings(component.form.value);
    expect(update).toHaveBeenCalledWith('space-1', 'root1', { ...settings, acceptedLosses: [] });
    // The server refuses an unknown field (a strict body): only the schema's settings are sent.
    expect(
      Object.keys(update.mock.calls[0][2]).every(key =>
        ['displayName', 'description', 'previewField', 'labels', 'fields', 'acceptedLosses'].includes(key),
      ),
    ).toBe(true);
    expect(success).toHaveBeenCalledWith('Schema has been updated.');
    expect(component.isSaveLoading()).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);

    expect(component.isSaveLoading()).toBe(false);
  });

  it('save() notifies an error on failure, and Save stops spinning (an error never completes)', async () => {
    vi.useFakeTimers();
    const { component, update, error } = setup(rootSchema());
    update.mockReturnValue(throwError(() => new Error('boom')));

    component.save();

    expect(error).toHaveBeenCalledWith('Schema can not be updated.');
    expect(component.isSaveLoading()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(component.isSaveLoading()).toBe(false);
  });

  describe('deprecated fields', () => {
    const title = { name: 'title', kind: SchemaFieldKind.TEXT };
    const old = { name: 'old', kind: SchemaFieldKind.TEXT, deprecated: true, deprecatedDescription: 'Use title' };
    const older = { name: 'older', kind: SchemaFieldKind.TEXT, deprecated: true };
    const left = (component: EditCompComponent) => [...component['documentsLeft']()];

    it('says what each still waits for, read again after a save', () => {
      const { component, findDeprecations } = setup(rootSchema({ name: 'page', fields: [title, old, older] as never }));
      expect(findDeprecations).toHaveBeenCalledExactlyOnceWith('space-1');
      expect(left(component)).toEqual([]);

      const fields = [
        { name: 'old', documents: 7 },
        { name: 'older', documents: 0 },
      ];
      findDeprecations.mockReturnValue(
        of([
          { schema: 'other', fields: [{ name: 'old', documents: 1 }], values: [] },
          { schema: 'page', fields, values: [] },
        ]),
      );
      component.save();

      expect(left(component)).toEqual([
        ['old', '7 documents left'],
        ['older', 'Not used any more, can be deleted'],
      ]);
    });

    it('asks nothing without one, and shows no count when the server can not say', () => {
      const { findDeprecations } = setup(rootSchema({ fields: [title] as never }));
      expect(findDeprecations).not.toHaveBeenCalled();
      TestBed.resetTestingModule();

      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { component, findDeprecations: failing } = setup(rootSchema({ fields: [title] as never }));
      failing.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      component['applySchema'](rootSchema({ fields: [old] as never }));
      expect(failing).toHaveBeenCalledTimes(1);
      expect(left(component)).toEqual([]);
    });

    it('sends a deprecated field without required, and no switch that is off', () => {
      const required = { ...title, required: true, translatable: false };
      const { component, update } = setup(rootSchema({ fields: [required, { ...required, name: 'lead' }] as never }), [], true);
      component.fieldControlAt(0, 'deprecated')?.setValue(true);
      component.fieldControlAt(1, 'required')?.setValue(false);

      component.save();

      const [sentTitle, sentLead] = update.mock.calls[0][2].fields;
      expect(sentTitle).toMatchObject({ name: 'title', deprecated: true });
      expect(sentLead).toMatchObject({ name: 'lead' });
      for (const it of [sentTitle, sentLead]) {
        expect(it).not.toHaveProperty('required');
        expect(it).not.toHaveProperty('translatable');
      }
    });

    it('sends both keys while it is on, neither once it is off', () => {
      const { component, update } = setup(rootSchema({ fields: [title, old, older] as never }), [], true);
      component.fieldControlAt(2, 'deprecated')?.setValue(false);
      component.fieldControlAt(2, 'deprecatedDescription')?.setValue('Never sent');

      component.save();

      const [sentTitle, sentOld, sentOlder] = update.mock.calls[0][2].fields;
      expect(sentOld).toMatchObject({ deprecated: true, deprecatedDescription: 'Use title' });
      for (const it of [sentTitle, sentOlder]) {
        expect(it).not.toHaveProperty('deprecated');
        expect(it).not.toHaveProperty('deprecatedDescription');
      }
    });
  });

  describe('a deprecated schema', () => {
    it('sends both keys while it is on, neither once it is off', () => {
      const { component, update } = setup(rootSchema({ deprecated: true, deprecatedDescription: 'Use article' }), [], true);
      expect(component.form.value).toMatchObject({ deprecated: true, deprecatedDescription: 'Use article' });

      component.save();
      expect(update.mock.calls[0][2]).toMatchObject({ deprecated: true, deprecatedDescription: 'Use article' });

      component.form.controls['deprecated'].setValue(false);
      component.save();
      expect(update.mock.calls[1][2]).not.toHaveProperty('deprecated');
      expect(update.mock.calls[1][2]).not.toHaveProperty('deprecatedDescription');
    });

    it('says what it means, by the type', () => {
      const meaning = (type: SchemaType.ROOT | SchemaType.NODE) => {
        const { component } = setup(rootSchema({ type }));
        TestBed.resetTestingModule();
        return component['deprecatedMeaning']();
      };
      expect(meaning(SchemaType.ROOT)).toContain('No new documents');
      expect(meaning(SchemaType.NODE)).toContain('No new blocks');
    });
  });

  describe('save() when the website would lose content', () => {
    const title = { name: 'title', kind: SchemaFieldKind.TEXT, displayName: 'Title' };
    const body = { name: 'body', kind: SchemaFieldKind.SCHEMAS, displayName: 'Body', schemas: ['banner'] };
    const documents = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };
    const banner = rootSchema({ id: 'b', name: 'banner', type: SchemaType.NODE, displayName: 'Banner' });

    /** The editor of a schema with both fields, `title` deleted and `banner` taken off `body`. */
    function edited() {
      const it = setup(rootSchema({ fields: [title, body] as never }), [banner], true);
      it.component.removeComponent(new MouseEvent('click'), 0);
      it.component.fieldControlAt(0, 'schemas')?.setValue([]);
      return it;
    }

    it('asks the server with the new fields, and saves without a question when nothing is lost', () => {
      const { component, findLosses, open, update } = edited();

      component.save();

      expect(findLosses).toHaveBeenCalledWith('space-1', 'root1', { fields: [expect.objectContaining({ name: 'body', schemas: [] })] });
      expect(open).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('asks by display names, and saves what was checked once confirmed', () => {
      const { component, findLosses, open, answer, update } = edited();
      findLosses.mockReturnValue(
        of([
          { reason: 'field-removed', field: 'title', documents },
          { reason: 'schema-unlisted', field: 'body', schema: 'banner', documents },
        ]),
      );

      component.save();

      expect(open.mock.calls[0][1].context).toEqual({
        items: [
          { label: 'Deleted or renamed field Title', documents, effect: 'goes', untilSaved: false },
          { label: 'Banner, in the field Body', documents, effect: 'goes', untilSaved: false },
        ],
        offerDeprecation: 'field',
        kindChanges: [],
      });
      expect(update).not.toHaveBeenCalled();
      expect(component.isSaveLoading()).toBe(true);

      answer.next('save');

      expect(update.mock.calls[0][2].fields).toEqual(findLosses.mock.calls[0][2].fields);
      expect(update.mock.calls[0][2].acceptedLosses).toMatchObject([
        { reason: 'field-removed', field: 'title' },
        { reason: 'schema-unlisted', field: 'body', schema: 'banner' },
      ]);
    });

    it('offers to deprecate only a deleted field that was not deprecated', () => {
      const losing = (deprecated: boolean, reason: string) => {
        const it = setup(rootSchema({ fields: [{ ...title, deprecated }, body] as never }), [banner], true);
        it.component.removeComponent(new MouseEvent('click'), 0);
        it.findLosses.mockReturnValue(of([{ reason, field: 'title', documents }]));
        it.component.save();
        TestBed.resetTestingModule();
        return it.open.mock.calls[0][1].context.offerDeprecation;
      };

      expect(losing(false, 'field-removed')).toBe('field');
      expect(losing(true, 'field-removed')).toBeUndefined();
      expect(losing(false, 'kind-changed')).toBeUndefined();
    });

    it('says what to do instead of changing the kind of a field, unless it is deprecated', () => {
      const changing = (deprecated: boolean) => {
        const it = setup(rootSchema({ fields: [{ ...title, deprecated }, body] as never }), [banner], true);
        it.component.fieldControlAt(0, 'kind')?.setValue(SchemaFieldKind.NUMBER);
        it.findLosses.mockReturnValue(of([{ reason: 'kind-changed', field: 'title', documents }]));
        it.component.save();
        TestBed.resetTestingModule();
        return it.open.mock.calls[0][1].context;
      };

      expect(changing(false)).toMatchObject({ offerDeprecation: undefined, kindChanges: [{ field: 'Title', kind: 'Number' }] });
      expect(changing(true).kindChanges).toEqual([]);
    });

    it('brings a deleted field back where it was, deprecated, and saves that with the other changes', () => {
      const root = rootSchema({ previewField: 'title', fields: [{ ...title, required: true }, body] } as never);
      const { component, findLosses, open, answer, update } = setup(root, [banner], true);
      component.removeComponent(new MouseEvent('click'), 0);
      component.fieldControlAt(0, 'schemas')?.setValue([]);
      const unlisted = { reason: 'schema-unlisted', field: 'body', schema: 'banner', documents };
      findLosses.mockReturnValueOnce(of([{ reason: 'field-removed', field: 'title', documents }, unlisted]));
      findLosses.mockReturnValue(of([unlisted]));

      component.save();
      answer.next('deprecate');

      // What is still lost is asked about.
      expect(open).toHaveBeenCalledTimes(2);
      expect(open.mock.calls[1][1].context.items).toHaveLength(1);
      expect(update).not.toHaveBeenCalled();
      answer.next('save');
      expect(update.mock.calls[0][2]).toMatchObject({
        previewField: 'title',
        fields: [
          { name: 'title', kind: 'text', displayName: 'Title', deprecated: true },
          { name: 'body', schemas: [] },
        ],
        acceptedLosses: [{ reason: 'schema-unlisted' }],
      });
      expect(update.mock.calls[0][2].fields[0]).not.toHaveProperty('required');
    });

    it('keeps the unsaved changes when cancelled, and Save asks again', () => {
      const { component, findLosses, open, answer, update } = edited();
      findLosses.mockReturnValue(of([{ reason: 'field-removed', field: 'title', documents }]));

      component.save();
      answer.next(undefined);

      expect(update).not.toHaveBeenCalled();
      expect(component.isFormDirty).toBe(true);
      expect(component.fields.length).toBe(1);
      expect(component.isSaveLoading()).toBe(false);
      component.save();
      expect(open).toHaveBeenCalledTimes(2);
    });

    it('Ctrl+S opens no second question while one is open', () => {
      const { component, findLosses, open } = edited();
      findLosses.mockReturnValue(of([{ reason: 'field-removed', field: 'title', documents }]));
      const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

      component.captureKeyboard(event);
      component.captureKeyboard(event);

      expect(findLosses).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(1);
    });

    it('asks, uncounted, when the server can not say and the editor sees a loss itself', () => {
      const { component, findLosses, open, answer, update } = edited();
      findLosses.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));

      component.save();

      expect(open.mock.calls[0][1].context.items).toEqual([
        { label: 'Deleted or renamed field Title', documents: undefined, effect: 'goes', untilSaved: false },
        { label: 'Banner, in the field Body', documents: undefined, effect: 'goes', untilSaved: false },
      ]);
      answer.next('save');
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('saves without a question when the server can not say and no field changed', () => {
      const { component, findLosses, open, update } = setup(rootSchema({ fields: [title] as never }));
      findLosses.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));

      component.save();

      expect(open).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('leaves fields the server refuses to the save, which says why', () => {
      const { component, findLosses, open, update } = edited();
      findLosses.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));

      component.save();

      expect(open).not.toHaveBeenCalled();
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('asks and saves nothing once the editor was left', () => {
      const { fixture, component, findLosses, open, update } = edited();
      const losses = new Subject<never[]>();
      findLosses.mockReturnValue(losses);

      component.save();
      fixture.destroy();
      losses.next([]);

      expect(open).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('back() navigates to the schemas list', () => {
    const { component, navigate } = setup(rootSchema());

    component.back();

    expect(navigate).toHaveBeenCalledWith(['features', 'spaces', 'space-1', 'schemas']);
  });
});
