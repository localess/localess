import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA } from '@angular/cdk/dialog';
import { vi } from 'vitest';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { Locale } from '@localess/shared';

import { ImportDialogContext } from './import-dialog.model';
import { ImportDialogComponent } from './import-dialog.component';

describe('ImportDialogComponent', () => {
  const locales: Locale[] = [
    { id: 'en', name: 'English' },
    { id: 'de', name: 'German' },
  ];

  function setup(context: ImportDialogContext) {
    const close = vi.fn();
    TestBed.overrideComponent(ImportDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: context },
        { provide: BrnDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(ImportDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  function fileChangeEvent(file: File): Event {
    const input = document.createElement('input');
    input.type = 'file';
    Object.defineProperty(input, 'files', { value: [file] });
    return { target: input } as unknown as Event;
  }

  it('needs the file and its locale', () => {
    const { component, close } = setup({ locales });

    expect(component.form.valid).toBe(false);
    component.save();
    expect(close).not.toHaveBeenCalled();
  });

  it('preselects the locale from the file name', () => {
    const { component, close } = setup({ locales });

    component.onFileChange(fileChangeEvent(new File(['{}'], 'de.json')));

    expect(component.form.value.locale).toBe('de');
    expect(component.form.valid).toBe(true);
    component.save();
    expect(close).toHaveBeenCalledWith({ file: expect.any(File), locale: 'de' });
  });

  it('a file whose name is no locale of the space needs one chosen, and keeps the one chosen before', () => {
    const { component } = setup({ locales });

    component.onFileChange(fileChangeEvent(new File(['{}'], 'messages.json')));
    expect(component.form.value.locale).toBeNull();
    expect(component.form.valid).toBe(false);

    component.form.patchValue({ locale: 'en' });
    component.onFileChange(fileChangeEvent(new File(['{}'], 'other.json')));
    expect(component.form.value.locale).toBe('en');
    expect(component.form.valid).toBe(true);
  });

  it('flags a file of another type, until another one is chosen', () => {
    const { component } = setup({ locales });
    component.form.patchValue({ locale: 'de' });

    component.onFileChange(fileChangeEvent(new File(['PK'], 'site-translations.localess.zip')));
    expect(component.fileWrong).toBe(true);
    expect(component.form.valid).toBe(false);

    component.onFileChange(fileChangeEvent(new File(['{}'], 'de.json')));
    expect(component.fileWrong).toBe(false);
    expect(component.form.valid).toBe(true);
  });

  it('localeItemToString() shows the locale name, or falls back to the raw value', () => {
    const { component } = setup({ locales });

    expect(component['localeItemToString']('de')).toBe('German');
    expect(component['localeItemToString']('fr')).toBe('fr');
  });

  it('names the locale select by its label: the label points at the select button', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { locales } },
        { provide: BrnDialogRef, useValue: { close: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(ImportDialogComponent);
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;
    const label = element.querySelector('label');
    expect(label?.textContent?.trim()).toBe('Locale');
    expect(element.querySelector(`#${label?.htmlFor}`)?.tagName).toBe('BUTTON');
  });
});
