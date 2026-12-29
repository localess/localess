import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { TranslationService } from '@core/services/translation.service';
import { Locale } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { ExportDialogComponent } from './export-dialog.component';

describe('ExportDialogComponent', () => {
  const locales: Locale[] = [
    { id: 'en', name: 'English' },
    { id: 'de', name: 'German' },
  ];

  function setup(values: Record<string, string> = {}) {
    const close = vi.fn();
    const exportLocale = vi.fn(() => of(values));
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { spaceId: 's1', locales } },
        { provide: BrnDialogRef, useValue: { close } },
        { provide: TranslationService, useValue: { exportLocale } },
      ],
    });
    const fixture = TestBed.createComponent(ExportDialogComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const dropped = () => {
      fixture.detectChanges();
      return element.querySelector('[data-testid=export-dropped]')?.textContent?.replace(/\s+/g, ' ').trim();
    };
    return { component: fixture.componentInstance, close, exportLocale, element, dropped };
  }

  it('needs the locale chosen; the file is flat unless nested is chosen', () => {
    const { component, close } = setup();

    expect(component.form.value).toEqual({ locale: null, format: 'flat' });
    component.save();
    expect(close).not.toHaveBeenCalled();
    component.form.patchValue({ locale: 'de' });
    component.save();
    expect(close).toHaveBeenLastCalledWith({ locale: 'de', format: 'flat' });
    component.form.patchValue({ format: 'nested' });
    component.save();
    expect(close).toHaveBeenLastCalledWith({ locale: 'de', format: 'nested' });
  });

  it('names the keys a nested file leaves out, and nothing for a flat one', () => {
    const { component, exportLocale, dropped } = setup({ button: 'Knopf', 'button.save': 'Speichern', title: 'Titel' });
    component.form.patchValue({ locale: 'de' });
    expect(dropped()).toBeUndefined();
    expect(exportLocale).not.toHaveBeenCalled();

    component.form.patchValue({ format: 'nested' });
    expect(exportLocale).toHaveBeenCalledWith('s1', 'de');
    expect(dropped()).toBe('Left out of the nested file: a key that is both a text and a group. button');

    component.form.patchValue({ format: 'flat' });
    expect(dropped()).toBeUndefined();
  });

  it('names ten of them, and how many more there are', () => {
    const names = Array.from({ length: 12 }, (_, i) => `k${String.fromCharCode(97 + i)}`);
    const { component, dropped } = setup(
      Object.fromEntries(
        names.flatMap(it => [
          [it, 'x'],
          [`${it}.child`, 'y'],
        ]),
      ),
    );
    component.form.patchValue({ locale: 'de', format: 'nested' });
    expect(dropped()).toMatch(/^Left out of the nested file: keys that are both a text and a group\. ka, kb, .*kj and 2 more$/);
  });

  it('still exports when the keys can not be read', () => {
    const { component, exportLocale, dropped } = setup();
    exportLocale.mockReturnValue(throwError(() => new Error('boom')));
    component.form.patchValue({ locale: 'de', format: 'nested' });
    expect(dropped()).toBeUndefined();
    expect(component.form.valid).toBe(true);
  });

  it('localeItemToString() shows the locale name, or falls back to the raw value', () => {
    const { component } = setup();
    expect(component['localeItemToString']('de')).toBe('German');
    expect(component['localeItemToString']('fr')).toBe('fr');
  });

  it('names its controls by their labels', () => {
    const { element } = setup();
    const labels = Array.from(element.querySelectorAll('label')).map(it => [it.textContent!.trim().split(' ')[0], it.htmlFor]);
    expect(labels).toEqual([
      ['Locale', 'locale-trigger'],
      ['Flat', 'format-flat'],
      ['Nested', 'format-nested'],
    ]);
    for (const [, id] of labels) expect(element.querySelector(`#${id}`)).not.toBeNull();
  });
});
