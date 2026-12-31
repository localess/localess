import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA } from '@angular/cdk/dialog';
import { vi } from 'vitest';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { AssetFile } from '@localess/shared';

import { EditFileDialogContext } from './edit-file-dialog.model';
import { EditFileDialogComponent } from './edit-file-dialog.component';

describe('EditFileDialogComponent', () => {
  function setup(context: EditFileDialogContext) {
    const close = vi.fn();
    TestBed.overrideComponent(EditFileDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: context },
        { provide: BrnDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(EditFileDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  /** The dialog as rendered. */
  async function render(asset: Partial<AssetFile>): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { asset } },
        { provide: BrnDialogRef, useValue: { close: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(EditFileDialogComponent);
    fixture.detectChanges();
    // The fields read their control's state a microtask later.
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('says at once why a stored name or alt text over the limit can not be saved', async () => {
    const save = (element: HTMLElement) => [...element.querySelectorAll('button')].find(it => it.textContent.includes('Save'))!;
    const long = await render({ name: 'n'.repeat(251), type: 'image/png', alt: 'a'.repeat(501) });
    const errors = [...long.querySelectorAll('hlm-field-error:not([hidden])')].map(it => it.textContent.trim());
    expect(errors).toEqual(['Maximum length is 250.', 'Maximum length is 500.']);
    expect(save(long).disabled).toBe(true);

    TestBed.resetTestingModule();
    const fits = await render({ name: 'n'.repeat(250), type: 'image/png', alt: 'a'.repeat(500) });
    expect(fits.querySelectorAll('hlm-field-error:not([hidden])')).toHaveLength(0);
    expect(save(fits).disabled).toBe(false);
  });

  it('detects image files from their mime type', () => {
    const asset = { name: 'photo', type: 'image/png' } as AssetFile;
    const { component } = setup({ asset });

    expect(component.isImage).toBe(true);
  });

  it('does not treat non-image files as images', () => {
    const asset = { name: 'doc', type: 'application/pdf' } as AssetFile;
    const { component } = setup({ asset });

    expect(component.isImage).toBe(false);
  });

  it('patches the form with the asset name/alt on init', () => {
    const asset = { name: 'photo', type: 'image/png', alt: 'A photo' } as AssetFile;
    const { component } = setup({ asset });

    expect(component.form.value).toEqual({ name: 'photo', alt: 'A photo' });
  });

  it('can be saved unchanged whatever name the file was uploaded with', () => {
    for (const name of ['a', 'ab', ' logo ', 'x'.repeat(250)]) {
      TestBed.resetTestingModule();
      const { component } = setup({ asset: { name, type: 'image/png' } as AssetFile });

      expect(component.form.valid, JSON.stringify(name)).toBe(true);
    }
  });

  it('accepts a name another asset of the folder has (duplicates are allowed)', () => {
    const asset = { name: 'photo', type: 'image/png' } as AssetFile;
    const { component } = setup({ asset });

    component.form.controls['name'].setValue('other');

    expect(component.form.controls['name'].errors).toBeNull();
  });
});
