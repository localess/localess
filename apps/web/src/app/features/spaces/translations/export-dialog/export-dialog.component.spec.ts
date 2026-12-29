import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA } from '@angular/cdk/dialog';
import { vi } from 'vitest';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { Locale } from '@localess/shared';

import { ExportDialogContext } from './export-dialog.model';
import { ExportDialogComponent } from './export-dialog.component';

describe('ExportDialogComponent', () => {
  const locales: Locale[] = [
    { id: 'en', name: 'English' },
    { id: 'de', name: 'German' },
  ];

  function setup(context: ExportDialogContext) {
    const close = vi.fn();
    TestBed.overrideComponent(ExportDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: context },
        { provide: BrnDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(ExportDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  it('needs the locale chosen, and answers it', () => {
    const { component, close } = setup({ locales });

    expect(component.form.value).toEqual({ locale: null });
    expect(component.form.valid).toBe(false);
    component.save();
    expect(close).not.toHaveBeenCalled();
    component.form.patchValue({ locale: 'de' });
    expect(component.form.valid).toBe(true);
    component.save();
    expect(close).toHaveBeenCalledWith({ locale: 'de' });
  });

  it('localeItemToString() shows the locale name, or falls back to the raw value', () => {
    const { component } = setup({ locales });

    expect(component['localeItemToString']('de')).toBe('German');
    expect(component['localeItemToString']('fr')).toBe('fr');
  });

  it('names the select by its label: the label points at the select button', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { locales } },
        { provide: BrnDialogRef, useValue: { close: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(ExportDialogComponent);
    fixture.detectChanges();

    const element: HTMLElement = fixture.nativeElement;
    const labels = Array.from(element.querySelectorAll('label'));
    expect(labels.map(it => it.textContent?.trim())).toEqual(['Locale']);
    for (const label of labels) {
      expect(element.querySelector(`#${label.htmlFor}`)?.tagName).toBe('BUTTON');
    }
  });
});
