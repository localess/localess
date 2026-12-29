import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { TranslationService } from '@core/services/translation.service';
import { Locale } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { ExportDialogComponent } from './export-dialog.component';

describe('ExportDialogComponent', () => {
  const locales: Locale[] = [
    { id: 'en', name: 'English' },
    { id: 'de', name: 'German' },
  ];

  function setup(values: Record<string, string> = {}) {
    const close = vi.fn();
    const exportLocale = vi.fn((): Observable<Record<string, string>> => of(values));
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
    const text = () => {
      fixture.detectChanges();
      return element.textContent!.replace(/\s+/g, ' ').trim();
    };
    const button = () => {
      fixture.detectChanges();
      return element.querySelector<HTMLButtonElement>('hlm-dialog-footer button:last-child')!;
    };
    return { component: fixture.componentInstance, close, exportLocale, element, dropped, text, button };
  }

  it('needs the locale chosen; the file is flat unless nested is chosen', () => {
    const { component, close, button } = setup({ title: 'Titel' });

    expect(component.form.value).toEqual({ locale: null, format: 'flat', missing: true });
    expect(button().disabled).toBe(true);
    component.save();
    expect(close).not.toHaveBeenCalled();
    component.form.patchValue({ locale: 'de' });
    component.save();
    expect(close).toHaveBeenLastCalledWith({ locale: 'de', format: 'flat', missing: false });
    component.form.patchValue({ format: 'nested' });
    component.save();
    expect(close).toHaveBeenLastCalledWith({ locale: 'de', format: 'nested', missing: false });
  });

  it('names the keys a nested file leaves out, and nothing for a flat one', () => {
    const { component, exportLocale, dropped } = setup({ button: 'Knopf', 'button.save': 'Speichern', title: 'Titel' });
    component.form.patchValue({ locale: 'de' });
    expect(dropped()).toBeUndefined();

    component.form.patchValue({ format: 'nested' });
    expect(dropped()).toBe('Left out of the nested file: a key that is both a text and a group. button');

    component.form.patchValue({ format: 'flat' });
    expect(dropped()).toBeUndefined();
    // Read once per locale, whatever the format.
    expect(exportLocale).toHaveBeenCalledExactlyOnceWith('s1', 'de');
  });

  it('says how many keys have a text, and includes the others unless told not to', () => {
    const { component, close, text, button, element } = setup({ a1: 'A', b1: '', c1: 'C', d1: '' });
    component.form.patchValue({ locale: 'de' });
    expect(text()).toContain('2 of 4 keys have a text in German.');
    expect(text()).toContain('Include the 2 keys without a text');
    expect(button().textContent!.trim()).toBe('Export 4 keys');
    component.save();
    expect(close).toHaveBeenLastCalledWith({ locale: 'de', format: 'flat', missing: true });

    component.form.patchValue({ missing: false });
    expect(button().textContent!.trim()).toBe('Export 2 keys');
    component.save();
    expect(close).toHaveBeenLastCalledWith({ locale: 'de', format: 'flat', missing: false });
    expect(element.querySelector('hlm-checkbox')).not.toBeNull();
  });

  it.each([
    [{}, 'The space has no keys yet.', 'Export', true],
    [{ a1: 'A' }, 'The only key has a text in German.', 'Export 1 key', false],
    [{ a1: '' }, 'The only key has no text in German.', 'Export 1 key', false],
    [{ a1: 'A', b1: 'B' }, 'All 2 keys have a text in German.', 'Export 2 keys', false],
    [{ a1: 'A', b1: '' }, '1 of 2 keys has a text in German.', 'Export 2 keys', false],
  ])('tells %o', (values, summary, label, disabled) => {
    const { component, text, button } = setup(values);
    component.form.patchValue({ locale: 'de' });
    expect(text()).toContain(summary);
    expect([button().textContent!.trim(), button().disabled]).toEqual([label, disabled]);
  });

  it('has nothing to export when no key has a text and those are not included', () => {
    const { component, button } = setup({ a1: '', b1: '' });
    component.form.patchValue({ locale: 'de', missing: false });
    expect(button().disabled).toBe(true);
  });

  it('a key without a text makes a group of a nested file only when it is in it', () => {
    const { component, dropped, button } = setup({ button: 'Knopf', 'button.save': '' });
    component.form.patchValue({ locale: 'de', format: 'nested' });
    expect(dropped()).toContain('button');
    expect(button().textContent!.trim()).toBe('Export 1 key');
    component.form.patchValue({ missing: false });
    expect(dropped()).toBeUndefined();
    expect(button().textContent!.trim()).toBe('Export 1 key');
  });

  it('waits for the keys of the chosen locale', () => {
    const { component, exportLocale, text, button } = setup();
    const answer = new Subject<Record<string, string>>();
    exportLocale.mockReturnValue(answer);
    component.form.patchValue({ locale: 'de' });
    expect(text()).toContain('Reading the keys…');
    expect(button().disabled).toBe(true);
    answer.next({ a1: 'A' });
    expect(text()).not.toContain('Reading the keys…');
    expect(button().disabled).toBe(false);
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
    const { component, close, exportLocale, dropped, button } = setup();
    exportLocale.mockReturnValue(throwError(() => new Error('boom')));
    component.form.patchValue({ locale: 'de', format: 'nested' });
    expect(dropped()).toBeUndefined();
    expect([button().textContent!.trim(), button().disabled]).toEqual(['Export', false]);
    component.save();
    expect(close).toHaveBeenCalledWith({ locale: 'de', format: 'nested', missing: false });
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
