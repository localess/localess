import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Schema, SchemaType, SchemaUpdate, storedSettings } from '@localess/shared';
import { NotificationService } from '@core/services/notification.service';
import { PlatformService } from '@core/services/platform.service';
import { SchemaService } from '@core/services/schema.service';
import { SpaceStore } from '@core/stores/space.store';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { BehaviorSubject, NEVER, Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { LossDialogResult } from '../loss-dialog';
import { EditEnumComponent } from './edit-enum.component';

function enumSchema(overrides: Partial<Schema> = {}): Schema {
  return {
    id: 'enum1',
    name: 'enum1',
    type: SchemaType.ENUM,
    displayName: 'Enum',
    values: [],
    ...overrides,
  } as unknown as Schema;
}

/** The label input as the template passes it: Enter calls addLabel(input). */
function labelInput(value: string): HTMLInputElement {
  const input = document.createElement('input');
  input.value = value;
  return input;
}

describe('EditEnumComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(entity: Schema, allSchemas: Schema[] = [], isActionSave = false, entity$?: Observable<Schema>) {
    const schemas = signal(allSchemas);
    const findOne = vi.fn().mockReturnValue(entity$ ?? of(entity));
    const update = vi.fn().mockReturnValue(of(entity));
    const findLosses = vi.fn().mockReturnValue(of([]));
    const findDeprecations = vi.fn().mockReturnValue(of([]));
    const answer = new Subject<LossDialogResult | undefined>();
    const open = vi.fn().mockReturnValue({ closed$: answer });
    const success = vi.fn();
    const error = vi.fn();
    const navigate = vi.fn();

    TestBed.overrideComponent(EditEnumComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: SchemaService, useValue: { findOne, update, findLosses, findDeprecations } },
        { provide: SpaceStore, useValue: { role: signal('admin'), schemas, schemasLoaded: signal(true) } },
        { provide: NotificationService, useValue: { success, error } },
        { provide: PlatformService, useValue: { isActionSave: vi.fn().mockReturnValue(isActionSave) } },
        { provide: Router, useValue: { navigate } },
        { provide: HlmDialogService, useValue: { open } },
      ],
    });
    const fixture = TestBed.createComponent(EditEnumComponent);
    fixture.componentRef.setInput('spaceId', 'space-1');
    fixture.componentRef.setInput('schemaId', 'enum1');
    fixture.detectChanges();
    return {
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

  it('ignores a live answer older than the version just saved (a refetch that started before Save)', () => {
    const v1 = enumSchema({ updatedAt: '2026-01-01T10:00:00.000Z' });
    const live = new BehaviorSubject<Schema>(v1);
    const { component, findOne } = setup(v1, [], false, live);
    findOne.mockReturnValue(NEVER);
    component.addLabel(labelInput('sizes'));

    component.save();
    live.next(enumSchema({ updatedAt: '2026-01-01T10:00:00.000Z' }));

    expect(component.form.value['labels']).toEqual(['sizes']);
  });

  it('shows the schema name under the title, like the component editor (not the internal id)', () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SchemaService,
          useValue: {
            findOne: vi.fn().mockReturnValue(of(enumSchema({ id: '01a1-uuid', name: 'Color', displayName: 'Color' }))),
          },
        },
        { provide: SpaceStore, useValue: { role: signal('admin'), schemas: signal([]), schemasLoaded: signal(true) } },
        { provide: NotificationService, useValue: { success: vi.fn(), error: vi.fn() } },
        { provide: PlatformService, useValue: { isActionSave: vi.fn().mockReturnValue(false) } },
        { provide: Router, useValue: { navigate: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(EditEnumComponent);
    fixture.componentRef.setInput('spaceId', 'space-1');
    fixture.componentRef.setInput('schemaId', '01a1-uuid');
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('#Color');
    expect(text).not.toContain('#01a1-uuid');
  });

  it('loads the schema and populates the form on init', () => {
    const { component } = setup(enumSchema({ displayName: 'Enum' }));

    expect(component.entity?.id).toBe('enum1');
    expect(component.form.value['displayName']).toBe('Enum');
    expect(component.isLoading()).toBe(false);
  });

  it('populates one value group per existing enum value', () => {
    const { component } = setup(enumSchema({ values: [{ name: 'RED', value: 'red' }] }));

    expect(component.values.length).toBe(1);
    expect(component.valueControlAt(0, 'name')?.value).toBe('RED');
  });

  it('refuses a new value name the loaded schema already has', () => {
    const { component } = setup(enumSchema({ values: [{ name: 'Small', value: 'small' }] }));

    component.newFieldName.setValue('Small');

    expect(component.newFieldName.hasError('reservedName')).toBe(true);
  });

  it('removing a value frees its own name, not another one', () => {
    const { component } = setup(
      enumSchema({
        values: [
          { name: 'Small', value: 'small' },
          { name: 'Large', value: 'large' },
        ],
      }),
    );
    const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as MouseEvent;

    component.removeComponent(event, 1);

    component.newFieldName.setValue('Large');
    expect(component.newFieldName.hasError('reservedName')).toBe(false);
    component.newFieldName.setValue('Small');
    expect(component.newFieldName.hasError('reservedName')).toBe(true);
  });

  it('keeps unsaved values when another schema of the space changes (live)', () => {
    const { component, schemas } = setup(enumSchema());
    component.newFieldName.setValue('BLUE');
    component.addValueForm();

    schemas.set([enumSchema({ id: 'other', name: 'other' })]);
    TestBed.tick();

    expect(component.values.length).toBe(1);
  });

  it('addValueForm() with no argument pushes the pending new-field name and selects it', () => {
    const { component } = setup(enumSchema());
    component.newFieldName.setValue('BLUE');

    component.addValueForm();

    expect(component.values.length).toBe(1);
    expect(component.valueControlAt(0, 'name')?.value).toBe('BLUE');
    expect(component.valueControlAt(0, 'value')?.value).toBe('BLUE');
    expect(component.selectedFieldIdx()).toBe(0);
    expect(component.isFormDirty).toBe(true);
    expect(component.newFieldName.value).toBeFalsy();
  });

  it('addValueForm() with an element appends it without marking the form dirty', () => {
    const { component } = setup(enumSchema());

    component.addValueForm({ name: 'GREEN', value: 'green' });

    expect(component.values.length).toBe(1);
    expect(component.valueControlAt(0, 'value')?.value).toBe('green');
    expect(component.isFormDirty).toBe(false);
  });

  it('removeComponent() removes the value at the given index', () => {
    const { component } = setup(enumSchema());
    component.addValueForm({ name: 'A', value: 'a' });
    component.addValueForm({ name: 'B', value: 'b' });
    const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as MouseEvent;

    component.removeComponent(event, 0);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(component.values.length).toBe(1);
    expect(component.valueControlAt(0, 'name')?.value).toBe('B');
  });

  it('selectComponent() sets the selected field index', () => {
    const { component } = setup(enumSchema());

    component.selectComponent(1);

    expect(component.selectedFieldIdx()).toBe(1);
  });

  it('fieldDropDrop() reorders values', () => {
    const { component } = setup(enumSchema());
    component.addValueForm({ name: 'A', value: 'a' });
    component.addValueForm({ name: 'B', value: 'b' });

    component.fieldDropDrop({ previousIndex: 0, currentIndex: 1 } as never);

    expect(component.valueControlAt(0, 'name')?.value).toBe('B');
    expect(component.valueControlAt(1, 'name')?.value).toBe('A');
  });

  it('fieldDropDrop() no-ops when the index is unchanged', () => {
    const { component } = setup(enumSchema());
    component.addValueForm({ name: 'A', value: 'a' });

    component.fieldDropDrop({ previousIndex: 0, currentIndex: 0 } as never);

    expect(component.valueControlAt(0, 'name')?.value).toBe('A');
  });

  it('addLabel()/removeLabel() manage the labels array', () => {
    const { component } = setup(enumSchema());

    component.addLabel(labelInput('one'));
    component.addLabel(labelInput('two'));
    expect(component.form.value['labels']).toEqual(['one', 'two']);

    component.removeLabel('one');
    expect(component.form.value['labels']).toEqual(['two']);
  });

  it('addLabel() refuses a duplicate or invalid label, keeps the text, and marks the form dirty when it adds', () => {
    const { component } = setup(enumSchema());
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
    const { component, update } = setup(enumSchema(), [], true);
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

    component.captureKeyboard(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(update).toHaveBeenCalled();
  });

  it('captureKeyboard() does nothing for other key combinations', () => {
    const { component, update } = setup(enumSchema(), [], false);
    const event = { preventDefault: vi.fn() } as unknown as KeyboardEvent;

    component.captureKeyboard(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('save() updates the enum and notifies success, resetting the loading flag after a delay', async () => {
    vi.useFakeTimers();
    const { component, update, success } = setup(enumSchema());

    component.save();

    const settings: SchemaUpdate = storedSettings(component.form.value);
    expect(update).toHaveBeenCalledWith('space-1', 'enum1', { ...settings, acceptedLosses: [] });
    // The server refuses an unknown field (a strict body): only the schema's settings are sent.
    expect(
      Object.keys(update.mock.calls[0][2]).every(key => ['displayName', 'description', 'labels', 'values', 'acceptedLosses'].includes(key)),
    ).toBe(true);
    expect(success).toHaveBeenCalledWith('Schema has been updated.');
    expect(component.isSaveLoading()).toBe(true);

    await vi.advanceTimersByTimeAsync(1000);

    expect(component.isSaveLoading()).toBe(false);
  });

  describe('deprecated', () => {
    const red = { name: 'Red', value: 'red' };
    const blue = { name: 'Blue', value: 'blue', deprecated: true, deprecatedDescription: 'Use Navy' };
    const left = (component: EditEnumComponent) => [...component['documentsLeft']()];

    it('sends both keys of the enum and of its values while on, neither once off', () => {
      const entity = enumSchema({ deprecated: true, deprecatedDescription: 'Use brand', values: [red, blue] } as Partial<Schema>);
      const { component, update } = setup(entity);

      component.save();
      expect(update.mock.calls[0][2]).toMatchObject({ deprecated: true, deprecatedDescription: 'Use brand' });
      expect(update.mock.calls[0][2].values[0]).not.toHaveProperty('deprecated');
      expect(update.mock.calls[0][2].values[1]).toEqual(blue);

      component.form.controls['deprecated'].setValue(false);
      component.valueControlAt(1, 'deprecated')?.setValue(false);
      component.save();
      expect(update.mock.calls[1][2]).not.toHaveProperty('deprecated');
      expect(update.mock.calls[1][2]).not.toHaveProperty('deprecatedDescription');
      expect(update.mock.calls[1][2].values).toEqual([red, { name: 'Blue', value: 'blue' }]);
    });

    it('says what each value still waits for, by its stored value', () => {
      const old = { name: 'Old', value: 'old', deprecated: true };
      const entity = enumSchema({ name: 'colors', values: [red, blue, old] } as Partial<Schema>);
      const { component, findDeprecations } = setup(entity);
      expect(findDeprecations).toHaveBeenCalledExactlyOnceWith('space-1');
      expect(left(component)).toEqual([]);

      const values = [
        { value: 'blue', documents: 1 },
        { value: 'old', documents: 0 },
      ];
      findDeprecations.mockReturnValue(of([{ schema: 'colors', fields: [], values }]));
      component.save();

      expect(left(component)).toEqual([
        ['blue', '1 document left'],
        ['old', 'Not used any more, can be deleted'],
      ]);
    });

    it('asks nothing without a deprecated value, and shows no count when the server can not say', () => {
      const { component, findDeprecations } = setup(enumSchema({ values: [red] } as Partial<Schema>));
      expect(findDeprecations).not.toHaveBeenCalled();

      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      findDeprecations.mockReturnValue(throwError(() => new Error('offline')));
      component['applySchema'](enumSchema({ values: [blue] } as Partial<Schema>));
      expect(findDeprecations).toHaveBeenCalledTimes(1);
      expect(left(component)).toEqual([]);
    });
  });

  describe('save() of a value that documents have chosen', () => {
    const colors = enumSchema({ values: [{ name: 'Dark red', value: 'red' }] } as Partial<Schema>);
    const documents = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };
    const deleted = () => {
      const it = setup(colors);
      it.component.removeComponent(new MouseEvent('click'), 0);
      it.findLosses.mockReturnValue(of([{ reason: 'value-removed', value: 'red', documents }]));
      it.component.save();
      return it;
    };

    it('asks with the new values, and saves them once confirmed', () => {
      const { findLosses, open, answer, update } = deleted();

      expect(findLosses).toHaveBeenCalledExactlyOnceWith('space-1', 'enum1', { values: [] });
      expect(open.mock.calls[0][1].context.items).toEqual([
        { label: 'Deleted or changed option Dark red (red)', documents, effect: 'goes', untilSaved: false },
      ]);
      expect(update).not.toHaveBeenCalled();

      answer.next('save');
      expect(update.mock.calls[0][2]).toMatchObject({ values: [], acceptedLosses: [{ reason: 'value-removed', value: 'red' }] });
    });

    it('brings the value back, deprecated, and saves that', () => {
      const { component, findLosses, open, answer, update } = deleted();
      expect(open.mock.calls[0][1].context.offerDeprecation).toBe('value');
      findLosses.mockReturnValue(of([]));

      answer.next('deprecate');

      expect(open).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0][2]).toMatchObject({ values: [{ name: 'Dark red', value: 'red', deprecated: true }], acceptedLosses: [] });
      expect(component.values.length).toBe(1);
    });

    it('keeps the unsaved change when cancelled; a second Save meanwhile asks nothing', () => {
      const { component, open, answer, update } = deleted();
      component.save();
      expect(open).toHaveBeenCalledTimes(1);

      answer.next(undefined);
      expect(update).not.toHaveBeenCalled();
      expect(component.isFormDirty).toBe(true);
      expect(component.isSaveLoading()).toBe(false);
    });

    it('asks, uncounted, when the server can not say', () => {
      const { component, findLosses, open } = setup(colors);
      component.removeComponent(new MouseEvent('click'), 0);
      findLosses.mockReturnValue(throwError(() => new Error('offline')));

      component.save();

      expect(open.mock.calls[0][1].context.items).toEqual([
        { label: 'Deleted or changed option Dark red (red)', documents: undefined, effect: 'goes', untilSaved: false },
      ]);
    });
  });

  it('save() keeps edits made while the request is in flight: still dirty, not reloaded over', () => {
    const { component, update, findOne } = setup(enumSchema());
    const answer = new Subject<Schema>();
    update.mockReturnValue(answer);
    component.form.controls['displayName'].setValue('Sent');
    component.form.markAsDirty();
    findOne.mockClear();

    component.save();
    component.form.controls['displayName'].setValue('Typed while saving');
    answer.next(enumSchema({ displayName: 'Sent' }));
    answer.complete();

    expect(update.mock.calls[0][2]).toMatchObject({ displayName: 'Sent' });
    expect(component.form.controls['displayName'].value).toBe('Typed while saving');
    expect(component.form.dirty).toBe(true);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('save() marks the form saved and shows the schema the server answered, without reading it again', () => {
    const { component, update, findOne } = setup(enumSchema());
    update.mockReturnValue(of(enumSchema({ displayName: 'Stored' })));
    component.form.controls['displayName'].setValue('Sent');
    component.form.markAsDirty();
    findOne.mockClear();

    component.save();

    expect(component.form.dirty).toBe(false);
    expect(component.form.controls['displayName'].value).toBe('Stored');
    expect(findOne).not.toHaveBeenCalled();
  });

  it('save() notifies an error on failure, and Save stops spinning (an error never completes)', async () => {
    vi.useFakeTimers();
    const { component, update, error } = setup(enumSchema());
    update.mockReturnValue(throwError(() => new Error('boom')));

    component.save();

    expect(error).toHaveBeenCalledWith('Schema can not be updated.');
    expect(component.isSaveLoading()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(component.isSaveLoading()).toBe(false);
  });

  it('back() navigates to the schemas list', () => {
    const { component, navigate } = setup(enumSchema());

    component.back();

    expect(navigate).toHaveBeenCalledWith(['features', 'spaces', 'space-1', 'schemas']);
  });
});
