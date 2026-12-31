import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA } from '@angular/cdk/dialog';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { EditIdDialogContext } from './edit-id-dialog.model';
import { EditIdDialogComponent } from './edit-id-dialog.component';

describe('EditIdDialogComponent', () => {
  function setup(context: EditIdDialogContext) {
    const close = vi.fn();
    TestBed.overrideComponent(EditIdDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: context },
        { provide: BrnDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(EditIdDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  it('patches the form with the current name', () => {
    const { component } = setup({ name: 'MySchema', reservedNames: ['Other'] });

    expect(component.form.value).toEqual({ name: 'MySchema' });
    expect(component.form.valid).toBe(true);
  });

  it('rejects a name that collides with a reserved name', () => {
    const { component } = setup({ name: 'MySchema', reservedNames: ['Other'] });

    component.form.controls['name'].setValue('Other');

    expect(component.form.controls['name'].errors).toEqual({ reservedName: true });
  });
  it('closes with the bare name, not the form object', () => {
    const { component, close } = setup({ name: 'MySchema', reservedNames: ['Other'] });
    component.form.patchValue({ name: 'Renamed' });

    component.save();

    expect(close).toHaveBeenCalledWith({ name: 'Renamed' });
  });

  describe('of a schema in use', () => {
    const none = { count: 0, first: [] };
    const usage = { fields: [{ schema: 'page', field: 'items' }], contents: none, blocks: none };

    function render(context: EditIdDialogContext) {
      const close = vi.fn();
      TestBed.configureTestingModule({
        providers: [
          { provide: DIALOG_DATA, useValue: context },
          { provide: BrnDialogRef, useValue: { close, registerDescription: vi.fn(), unregisterDescription: vi.fn() } },
        ],
      });
      const fixture = TestBed.createComponent(EditIdDialogComponent);
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;
      const button = (name: string) => [...element.querySelectorAll('button')].find(it => it.textContent?.trim() === name);
      return { text: element.textContent?.replace(/\s+/g, ' ') ?? '', button, close };
    }

    it('refuses to save, saying where, and offers to deprecate it instead', () => {
      const { text, button, close } = render({ name: 'card', reservedNames: [], usage });

      expect(text).toContain("The ID can't be changed while the Schema is in use.");
      expect(text).toContain('page › items');
      expect(text).toContain('Create a new Schema with the new ID first.');
      expect(button('Save')?.disabled).toBe(true);
      button('Mark as Deprecated')?.click();
      expect(close).toHaveBeenCalledExactlyOnceWith({ deprecate: true });
    });

    it('refuses while documents hold its blocks; a deprecated one is not deprecated again', () => {
      const blocks = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };
      const { text, button } = render({ name: 'card', reservedNames: [], usage: { ...usage, fields: [], blocks }, deprecated: true });

      expect(text).toContain('Home (home)');
      expect(text).toContain('deprecated already');
      expect(button('Save')?.disabled).toBe(true);
      expect(button('Mark as Deprecated')).toBeUndefined();
    });

    it('saves when nothing uses the schema', () => {
      const { text, button } = render({ name: 'card', reservedNames: [], usage: { ...usage, fields: [] } });

      expect(text).toContain('Warning:');
      expect(button('Save')?.disabled).toBe(false);
      expect(button('Mark as Deprecated')).toBeUndefined();
    });
  });

  it('saves when the usage could not be read: the server still checks', () => {
    const { component } = setup({ name: 'card', reservedNames: [] });

    expect(component.inUse).toBeUndefined();
  });
});
