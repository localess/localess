import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { Router } from '@angular/router';
import { Schema, SchemaComponent, SchemaFieldKind, SchemaType } from '@localess/shared';
import { NotificationService } from '@core/services/notification.service';
import { SchemaService } from '@core/services/schema.service';
import { SpaceStore } from '@core/stores/space.store';
import { Observable, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { InUseDialogComponent } from './in-use-dialog';
import { SchemasComponent } from './schemas.component';

function schema(overrides: Partial<Schema> = {}): Schema {
  return { id: 's1', name: 's1', type: SchemaType.NODE, displayName: 'S1', ...overrides } as unknown as Schema;
}

describe('SchemasComponent', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  function setup(schemas: Schema[] = [], deprecations: () => Observable<unknown> = () => of([])) {
    const create = vi.fn().mockReturnValue(of(undefined));
    const rename = vi.fn().mockReturnValue(of(undefined));
    const findUsage = vi.fn().mockReturnValue(of({ fields: [], contents: { count: 0, first: [] }, blocks: { count: 0, first: [] } }));
    const findDeprecations = vi.fn().mockImplementation(deprecations);
    const deprecate = vi.fn().mockReturnValue(of(undefined));
    const deleteSchema = vi.fn().mockReturnValue(of(undefined));
    const navigate = vi.fn();
    const success = vi.fn();
    const error = vi.fn();
    const open = vi.fn();

    TestBed.overrideComponent(SchemasComponent, {
      set: { template: '<table llTableSort></table><ll-paginator [length]="0" />' },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: SchemaService, useValue: { create, rename, findUsage, findDeprecations, deprecate, remove: deleteSchema } },
        { provide: SpaceStore, useValue: { schemas: signal(schemas), schemasLoaded: signal(true) } },
        { provide: NotificationService, useValue: { success, error } },
        { provide: HlmDialogService, useValue: { open } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    const fixture = TestBed.createComponent(SchemasComponent);
    fixture.componentRef.setInput('spaceId', 'space-1');
    fixture.detectChanges();
    return {
      component: fixture.componentInstance,
      create,
      rename,
      findUsage,
      findDeprecations,
      deprecate,
      deleteSchema,
      navigate,
      success,
      error,
      open,
    };
  }

  function fakeEvent(): MouseEvent {
    return { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() } as unknown as MouseEvent;
  }

  function conflict(message: string): HttpErrorResponse {
    return new HttpErrorResponse({ status: 409, error: { message } });
  }

  it("shows the space's schemas from SpaceStore, sorted, without a request of its own", () => {
    const b = schema({ id: 'b', name: 'b', displayName: 'B' });
    const a = schema({ id: 'a', name: 'a', displayName: 'A' });
    const { component } = setup([b, a]);

    expect(component.schemas().map(s => s.id)).toEqual(['a', 'b']);
    expect(component.isLoading()).toBe(false);
  });

  it('says what each deprecated schema still waits for, by its type', () => {
    const named = (name: string, type: SchemaType, deprecated = true) => schema({ id: name, name, type, deprecated } as Partial<Schema>);
    const usage = (name: string, documents: number, fields: number) => ({
      schema: name,
      usage: { documents, fields },
      fields: [],
      values: [],
    });
    const { component, findDeprecations } = setup(
      [
        named('page', SchemaType.ROOT),
        named('banner', SchemaType.NODE),
        named('card', SchemaType.NODE),
        named('colors', SchemaType.ENUM),
        named('old', SchemaType.ENUM),
        named('kept', SchemaType.ROOT, false),
      ],
      () =>
        of([
          usage('page', 1, 0),
          usage('banner', 7, 2),
          usage('card', 0, 1),
          usage('colors', 0, 1),
          usage('old', 0, 0),
          // Only a field of it is deprecated.
          { schema: 'kept', fields: [{ name: 'title', documents: 3 }], values: [] },
        ]),
    );

    expect(findDeprecations).toHaveBeenCalledExactlyOnceWith('space-1');
    expect([...component['deprecatedLeft']()]).toEqual([
      ['page', ['1 document left']],
      ['banner', ['7 documents left', 'Allowed in 2 fields']],
      ['card', ['No documents left', 'Allowed in 1 field']],
      ['colors', ['Used by 1 field']],
      ['old', ['Not used any more, can be deleted']],
    ]);
  });

  it('asks nothing without a deprecated schema, and says nothing when the server can not', () => {
    const { findDeprecations } = setup([schema()]);
    expect(findDeprecations).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { component } = setup([schema({ deprecated: true })], () => throwError(() => new Error('offline')));
    expect(component['deprecatedLeft']().size).toBe(0);
    logged.mockRestore();
  });

  it("says the server's reason when a schema from before today's rules can not be marked as deprecated", () => {
    const { component, open, findUsage, deprecate, error } = setup([schema({ id: 's1', name: 'old' })]);
    const none = { count: 0, first: [] };
    findUsage.mockReturnValue(of({ fields: [], contents: { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] }, blocks: none }));
    open.mockReturnValue({ closed$: of(true) });
    const refused = new HttpErrorResponse({ status: 400, error: { message: ['labels.0: Labels have no spaces'] } });
    deprecate.mockReturnValue(throwError(() => refused));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    component.openDeleteDialog(fakeEvent(), component.schemas()[0]);

    expect(error).toHaveBeenCalledWith("Schema 'old' can not be marked as deprecated.", {
      description: 'labels.0: Labels have no spaces',
    });
    logged.mockRestore();
  });

  it('onFilterChange() serializes the value and updates selectedLabels', () => {
    const { component } = setup();

    component.onFilterChange({ search: '', labels: ['a', 'b'] });

    expect(component.selectedLabels()).toEqual(['a', 'b']);
    expect(component.dataSource.filter).toBe(JSON.stringify({ search: '', labels: ['a', 'b'] }));
  });

  it('onFilterChange() defaults selectedLabels to an empty array', () => {
    const { component } = setup();

    component.onFilterChange({ search: '' });

    expect(component.selectedLabels()).toEqual([]);
  });

  it('openAddDialog() creates the schema and notifies success when confirmed', () => {
    const { component, open, create, success } = setup([schema({ id: 'uuid-existing', name: 'existing' })]);
    open.mockReturnValue({ closed$: of({ name: 'new', type: SchemaType.NODE }) });

    component.openAddDialog();

    expect(open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ context: { reservedNames: ['existing'] } }));
    expect(create).toHaveBeenCalledWith('space-1', { name: 'new', type: SchemaType.NODE });
    expect(success).toHaveBeenCalledWith('Schema has been created.');
  });

  it('openAddDialog() notifies an error on failure', () => {
    const { component, open, create, error } = setup();
    create.mockReturnValue(throwError(() => new Error('boom')));
    open.mockReturnValue({ closed$: of({ name: 'new', type: SchemaType.NODE }) });

    component.openAddDialog();

    expect(error).toHaveBeenCalledWith('Schema can not be created.');
  });

  it('openEditIdDialog() prevents default, updates the id, and notifies success', () => {
    const { component, open, rename, success } = setup();
    const event = fakeEvent();
    open.mockReturnValue({ closed$: of({ name: 'new-id' }) });
    const element = schema({ id: 's1' });

    component.openEditIdDialog(event, element);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopImmediatePropagation).toHaveBeenCalled();
    expect(rename).toHaveBeenCalledWith('space-1', element.id, 'new-id');
    expect(success).toHaveBeenCalledWith('Schema ID has been updated.');
  });

  it('openEditIdDialog() passes what uses the schema to the dialog, and opens it without when that fails', () => {
    const { component, open, findUsage } = setup();
    const inUse = { fields: [{ schema: 'page', field: 'items' }], contents: { count: 0, first: [] }, blocks: { count: 0, first: [] } };
    findUsage.mockReturnValue(of(inUse));
    open.mockReturnValue({ closed$: of(undefined) });

    component.openEditIdDialog(fakeEvent(), schema({ id: 's1', name: 'card' }));
    expect(findUsage).toHaveBeenCalledWith('space-1', 's1');
    expect(open.mock.calls[0][1].context).toMatchObject({ name: 'card', usage: inUse });

    findUsage.mockReturnValue(throwError(() => new Error('boom')));
    component.openEditIdDialog(fakeEvent(), schema({ id: 's1', name: 'card' }));
    expect(open.mock.calls[1][1].context.usage).toBeUndefined();
  });

  it("openEditIdDialog() shows the server's reason when it refuses the rename", () => {
    const { component, open, rename, error } = setup();
    open.mockReturnValue({ closed$: of({ name: 'tile' }) });
    rename.mockReturnValue(throwError(() => conflict("Schema 'card' is in use: referenced by 'page' field 'items'")));

    component.openEditIdDialog(fakeEvent(), schema({ id: 's1', name: 'card' }));

    expect(error).toHaveBeenCalledWith('Schema ID can not be updated.', {
      description: "Schema 'card' is in use: referenced by 'page' field 'items'",
    });
  });

  describe('of a schema in use', () => {
    const none = { count: 0, first: [] };
    const home = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };

    it.each([
      ['its documents', { fields: [], contents: home, blocks: none }],
      ['documents with its blocks', { fields: [], contents: none, blocks: home }],
      ['a field that names it', { fields: [{ schema: 'page', field: 'items' }], contents: none, blocks: none }],
    ])('openDeleteDialog() deletes nothing because of %s, and says where', (_, usage) => {
      const { component, open, findUsage, deleteSchema, deprecate } = setup();
      findUsage.mockReturnValue(of(usage));
      open.mockReturnValue({ closed$: of(undefined) });
      const element = schema({ id: 's1', name: 'page' });

      component.openDeleteDialog(fakeEvent(), element);

      expect(open).toHaveBeenCalledExactlyOnceWith(InUseDialogComponent, expect.objectContaining({ context: { schema: element, usage } }));
      expect(deleteSchema).not.toHaveBeenCalled();
      expect(deprecate).not.toHaveBeenCalled();
    });

    it('the delete and the rename dialog mark it as deprecated instead, on request', () => {
      const { component, open, findUsage, deleteSchema, rename, deprecate, success } = setup();
      findUsage.mockReturnValue(of({ fields: [], contents: home, blocks: none }));

      open.mockReturnValue({ closed$: of(true) });
      component.openDeleteDialog(fakeEvent(), schema({ id: 's1', name: 'page' }));
      open.mockReturnValue({ closed$: of({ deprecate: true }) });
      component.openEditIdDialog(fakeEvent(), schema({ id: 's2', name: 'card' }));

      expect(deprecate.mock.calls).toEqual([
        ['space-1', 's1'],
        ['space-1', 's2'],
      ]);
      expect(success).toHaveBeenCalledWith("Schema 'page' has been marked as deprecated.", expect.anything());
      expect(deleteSchema).not.toHaveBeenCalled();
      expect(rename).not.toHaveBeenCalled();
    });

    it("shows the server's reason when it can not be marked", () => {
      const { component, open, findUsage, deprecate, error } = setup();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      findUsage.mockReturnValue(of({ fields: [], contents: home, blocks: none }));
      open.mockReturnValue({ closed$: of(true) });
      deprecate.mockReturnValue(throwError(() => conflict('Changed meanwhile')));

      component.openDeleteDialog(fakeEvent(), schema({ id: 's1', name: 'page' }));

      expect(error).toHaveBeenCalledWith("Schema 'page' can not be marked as deprecated.", { description: 'Changed meanwhile' });
    });
  });

  it("openDeleteDialog() asks and deletes when nothing uses the schema, showing the server's reason if it refuses", () => {
    const { component, open, deleteSchema, error } = setup();
    open.mockReturnValue({ closed$: of(true) });

    component.openDeleteDialog(fakeEvent(), schema({ id: 's1', name: 'page' }));
    expect(deleteSchema).toHaveBeenCalledWith('space-1', 's1');

    deleteSchema.mockReturnValue(throwError(() => conflict("Schema 'page' is in use: used by 1 content: Home (home)")));
    component.openDeleteDialog(fakeEvent(), schema({ id: 's1', name: 'page' }));
    expect(error).toHaveBeenCalledWith("Schema 'page' can not be deleted.", {
      description: "Schema 'page' is in use: used by 1 content: Home (home)",
    });
  });

  it('openEditIdDialog() notifies an error on failure', () => {
    const { component, open, rename, error } = setup();
    rename.mockReturnValue(throwError(() => new Error('boom')));
    open.mockReturnValue({ closed$: of({ name: 'new-id' }) });

    component.openEditIdDialog(fakeEvent(), schema({ id: 's1' }));

    expect(error).toHaveBeenCalledWith('Schema ID can not be updated.');
  });

  it('onRowSelect() navigates to the component editor for ROOT/NODE schemas', () => {
    const { component, navigate } = setup();

    component.onRowSelect(schema({ id: 's1', name: 's1', type: SchemaType.ROOT }));

    expect(navigate).toHaveBeenCalledWith(['features', 'spaces', 'space-1', 'schemas', 'comp', 's1']);
  });

  it('onRowSelect() navigates to the enum editor for ENUM schemas', () => {
    const { component, navigate } = setup();

    component.onRowSelect(schema({ id: 's1', name: 's1', type: SchemaType.ENUM }));

    expect(navigate).toHaveBeenCalledWith(['features', 'spaces', 'space-1', 'schemas', 'enum', 's1']);
  });

  it('openDeleteDialog() prevents default, deletes, and notifies success when confirmed', () => {
    const { component, open, deleteSchema, success } = setup();
    const event = fakeEvent();
    open.mockReturnValue({ closed$: of(true) });

    component.openDeleteDialog(event, schema({ id: 's1' }));

    expect(event.preventDefault).toHaveBeenCalled();
    expect(deleteSchema).toHaveBeenCalledWith('space-1', 's1');
    expect(success).toHaveBeenCalledWith("Schema 's1' has been deleted.");
  });

  it('openDeleteDialog() does not delete when cancelled', () => {
    const { component, open, deleteSchema } = setup();
    open.mockReturnValue({ closed$: of(undefined) });

    component.openDeleteDialog(fakeEvent(), schema({ id: 's1' }));

    expect(deleteSchema).not.toHaveBeenCalled();
  });
});
