import { DIALOG_DATA } from '@angular/cdk/dialog';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { NotificationService } from '@core/services/notification.service';
import { TranslationService } from '@core/services/translation.service';
import { REQUEST_MAX_BYTES, TranslationImportCheckResult } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { Observable, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';

import { ImportDialogComponent, ROWS_STEP } from './import-dialog.component';

const NOTHING: TranslationImportCheckResult = { changed: [], added: [], created: [], placeholders: [], invalid: [] };

describe('ImportDialogComponent', () => {
  const locales = [
    { id: 'en', name: 'English' },
    { id: 'de', name: 'German' },
    { id: 'ch', name: 'Chamorro' },
    { id: 'de-CH', name: 'German (Switzerland)' },
  ];

  function setup(result: Partial<TranslationImportCheckResult> | Observable<TranslationImportCheckResult> = {}) {
    const close = vi.fn();
    const checkImport = vi.fn(() => (result instanceof Observable ? result : of({ ...NOTHING, ...result })));
    const importLocale = vi.fn();
    const success = vi.fn();
    const error = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { spaceId: 's1', locales } },
        { provide: BrnDialogRef, useValue: { close } },
        { provide: TranslationService, useValue: { checkImport, import: importLocale } },
        { provide: NotificationService, useValue: { success, error } },
      ],
    });
    const fixture = TestBed.createComponent(ImportDialogComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const update = async () => {
      TestBed.tick();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const choose = async (content: unknown, name = 'de.json') => {
      await component.choose(new File([typeof content === 'string' ? content : JSON.stringify(content)], name));
      await update();
    };
    const text = () => element.textContent!.replace(/\s+/g, ' ');
    const buttons = () => [...element.querySelectorAll<HTMLButtonElement>('hlm-dialog-footer button')];
    const labels = () => buttons().map(it => it.textContent!.trim());
    return { component, close, checkImport, importLocale, success, error, element, update, choose, text, buttons, labels };
  }

  it('asks for a file and a locale first, the select named by its label', () => {
    const { checkImport, buttons, labels, element, text } = setup();

    expect(text()).toContain("Keys the space doesn't have are added; nothing is deleted.");
    expect(labels()).toEqual(['Cancel', 'Import']);
    expect(buttons()[1].disabled).toBe(true);
    expect(checkImport).not.toHaveBeenCalled();
    const label = element.querySelector('label');
    expect(label?.textContent?.trim()).toBe('Locale');
    expect(element.querySelector(`#${label?.htmlFor}`)?.tagName).toBe('BUTTON');
  });

  it.each([
    ['de.json', 'de'],
    ['DE.json', 'de'],
    ['my-space-de.json', 'de'],
    ['my-space-de-ch.json', 'de-CH'],
    ['messages.json', null],
  ])('%s chooses the locale %s', async (name, locale) => {
    const { component, choose } = setup();
    await choose({ a1: 'A' }, name);
    expect(component.form.value.locale).toBe(locale);
  });

  it('compares once a locale is chosen, again for another one, and keeps the chosen one for a file without', async () => {
    const { component, choose, checkImport, update, text } = setup();
    await choose({ a1: 'A' }, 'messages.json');
    expect(checkImport).not.toHaveBeenCalled();
    expect(text()).toContain('Choose the locale of this file to see what it changes.');

    component.form.patchValue({ locale: 'en' });
    await update();
    expect(text()).not.toContain('Choose the locale');
    expect(checkImport).toHaveBeenLastCalledWith('s1', { locale: 'en', values: { a1: 'A' } });

    component.form.patchValue({ locale: 'de' });
    await update();
    expect(checkImport).toHaveBeenLastCalledWith('s1', { locale: 'de', values: { a1: 'A' } });

    await choose({ b1: 'B' }, 'other.json');
    expect(checkImport).toHaveBeenLastCalledWith('s1', { locale: 'de', values: { b1: 'B' } });
  });

  it('reads flat, nested and mixed files', async () => {
    const { choose, checkImport } = setup();
    await choose({ 'nav.home': 'Start', nav: { about: { title: 'Über uns' } }, plain: 'Text' });
    expect(checkImport).toHaveBeenCalledWith('s1', {
      locale: 'de',
      values: { 'nav.home': 'Start', 'nav.about.title': 'Über uns', plain: 'Text' },
    });
  });

  it('shows what changes, is new and stays, and how many values it imports, with and without replacing', async () => {
    const { component, choose, element, labels, text, update } = setup({
      changed: [
        { key: 'k.pay', value: 'Bezahlen' },
        { key: 'k.empty', value: 'Leer' },
      ],
      added: ['k.gift'],
      created: ['k.typo'],
    });
    await choose({ 'k.pay': 'Jetzt bezahlen', 'k.empty': 'Ganz leer', 'k.gift': 'Geschenk', 'k.typo': 'Neu', 'k.same': 'Gleich' });

    expect([...element.querySelectorAll('[role=tab]')].map(it => it.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Changed 2',
      'New text 1',
      'New key 1',
      'Unchanged 1',
    ]);
    expect(element.querySelector('del')?.textContent).toBe('Bezahlen');
    expect(text()).toContain('Jetzt bezahlen');
    expect(text()).toContain('Untick it to import the 2 new values only.');
    expect(labels()).toEqual(['Cancel', 'Import 4 values']);

    component.form.patchValue({ replace: false });
    await update();
    // Now it is the file's text that goes.
    expect(element.querySelector('li')!.textContent!.replace(/\s+/g, ' ')).toContain('BezahlenJetzt bezahlen');
    expect(element.querySelector('del')?.textContent).toBe('Jetzt bezahlen');
    expect(text()).toContain('The 2 changed keys keep the value they have.');
    expect(labels()).toEqual(['Cancel', 'Import 2 values']);

    component.tab.set('added');
    await update();
    expect(text()).toContain('Geschenk');
    expect(text()).not.toContain('Jetzt bezahlen');
    expect(text()).not.toContain("The space doesn't have this key yet");

    component.tab.set('created');
    await update();
    expect(text()).toContain('k.typo');
    expect(text()).toContain("The space doesn't have this key yet: the import creates it.");
  });

  it.each([
    [{ added: ['k.gift'] }, 'added'],
    [{ created: ['k.gift'] }, 'created'],
  ])('opens on what is new, without a Replace checkbox, when nothing changes: %o', async (result, tab) => {
    const { component, choose, element, labels } = setup(result);
    await choose({ 'k.gift': 'Geschenk' });
    expect(component.tab()).toBe(tab);
    expect(element.querySelector('hlm-checkbox')).toBeNull();
    expect(labels()).toEqual(['Cancel', 'Import 1 value']);
  });

  it('warns about other placeholders than the original, those rows first, and only for texts it saves', async () => {
    const { component, choose, element, text, update, labels } = setup({
      changed: [
        { key: 'k.ok', value: 'Alt' },
        { key: 'k.pay', value: 'Jetzt {amount} zahlen' },
      ],
      added: ['k.fine', 'k.hi'],
      placeholders: [
        { key: 'k.pay', missing: ['{amount}'], unknown: ['{amuont}'] },
        { key: 'k.hi', missing: ['{{name}}'], unknown: [] },
      ],
    });
    await choose({ 'k.ok': 'Neu', 'k.pay': 'Zahle {amuont}', 'k.fine': 'Gut', 'k.hi': 'Hallo' });
    const keys = () => [...element.querySelectorAll('li > code')].map(it => it.textContent);
    const warned = () => [...element.querySelectorAll('[role=tab]')].filter(it => it.querySelector('ng-icon')).length;

    expect(text()).toContain("2 texts don't have the same placeholders as the original.");
    expect(warned()).toBe(2);
    expect(keys()).toEqual(['k.pay', 'k.ok']);
    expect(text()).toContain('{amount} is missing.');
    expect(text()).toContain('{amuont} is not in the original.');
    // A warning: nothing is held back.
    expect(labels()).toEqual(['Cancel', 'Import 4 values']);

    component.form.patchValue({ replace: false });
    await update();
    expect(text()).toContain("1 text doesn't have the same placeholders as the original.");
    expect(text()).not.toContain('{amount} is missing.');
    expect(warned()).toBe(1);

    component.tab.set('added');
    await update();
    expect(keys()).toEqual(['k.hi', 'k.fine']);
    expect(text()).toContain('{{name}} is missing.');
  });

  it('can not import when only changes are there and they are not to replace anything', async () => {
    const { component, choose, buttons, labels, update } = setup({ changed: [{ key: 'k1', value: 'Alt' }] });
    await choose({ k1: 'Neu' });
    component.form.patchValue({ replace: false });
    await update();
    expect(labels()).toEqual(['Cancel', 'Import']);
    expect(buttons()[1].disabled).toBe(true);
  });

  it('shows a long list a step at a time', async () => {
    const keys = Array.from({ length: 250 }, (_, i) => `k${i}`);
    const { component, choose, element, text, update } = setup({ added: keys });
    await choose(Object.fromEntries(keys.map(key => [key, key])));
    expect(element.querySelectorAll('li code')).toHaveLength(ROWS_STEP);
    expect(text()).toContain('and 150 more');

    component.onRowsEndInView(true);
    component.onRowsEndInView(false);
    await update();
    expect(element.querySelectorAll('li code')).toHaveLength(2 * ROWS_STEP);
    component.onRowsEndInView(true);
    await update();
    expect(element.querySelectorAll('li code')).toHaveLength(250);
    expect(text()).not.toContain('more');
  });

  it('saves everything in one request, says how it went and closes', async () => {
    const { component, choose, close, importLocale, success, buttons, labels, update } = setup({
      changed: [{ key: 'k1', value: 'Alt' }],
      added: ['k2'],
    });
    const answer = new Subject<{ added: number; replaced: number }>();
    importLocale.mockReturnValue(answer);
    await choose({ k1: 'Neu', k2: 'Zwei' });

    buttons()[1].click();
    await update();
    expect(importLocale).toHaveBeenCalledExactlyOnceWith('s1', { locale: 'de', values: { k1: 'Neu', k2: 'Zwei' }, replace: true });
    expect(labels()).toEqual(['Cancel', 'Importing…']);
    expect(buttons().every(it => it.disabled)).toBe(true);
    component.save();
    expect(importLocale).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();

    answer.next({ added: 1, replaced: 1 });
    expect(success).toHaveBeenCalledWith('Translation Import finished: 1 value added, 1 replaced. Publish to make them live.');
    expect(close).toHaveBeenCalled();
  });

  it.each([
    [{ added: 1200, replaced: 40 }, '1,200 values added, 40 replaced. Publish to make them live.'],
    [{ added: 12, replaced: 0 }, '12 values added. Publish to make them live.'],
    [{ added: 0, replaced: 1 }, '1 value replaced. Publish to make it live.'],
    [{ added: 0, replaced: 0 }, 'nothing to change.'],
  ])('tells the result %o', async (result, message) => {
    const { component, choose, importLocale, success } = setup({ added: ['k1'] });
    importLocale.mockReturnValue(of(result));
    await choose({ k1: 'Neu' });
    component.save();
    expect(success).toHaveBeenCalledWith(`Translation Import finished: ${message}`);
  });

  it("stays open with the server's reason when the import is refused, and compares again", async () => {
    const { component, choose, close, checkImport, importLocale, error, labels, update } = setup({ added: ['k1'] });
    importLocale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { message: 'Not in space locales: de' } })));
    await choose({ k1: 'Neu' });
    component.save();
    await update();
    expect(error).toHaveBeenCalledWith('Translations can not be imported: Not in space locales: de');
    expect(close).not.toHaveBeenCalled();
    expect(checkImport).toHaveBeenCalledTimes(2);
    expect(component.form.enabled).toBe(true);
    expect(labels()).toEqual(['Cancel', 'Import 1 value']);
  });

  it("lists everything wrong with the file at once, the space's answer included, and imports nothing", async () => {
    const { choose, checkImport, buttons, labels, element, text } = setup({ invalid: ['checkout button'], added: ['ok.key'] });
    await choose({ 'cart.total': 5, tags: ['a'], 'checkout button': 'Zur Kasse', 'ok.key': 'Gut' });
    expect(checkImport).toHaveBeenCalledWith('s1', { locale: 'de', values: { 'checkout button': 'Zur Kasse', 'ok.key': 'Gut' } });
    expect(text()).toContain('3 problems. Nothing can be imported until they are fixed in the file.');
    expect([...element.querySelectorAll('li')].map(it => it.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'cart.totalThe value is a number, not a text.',
      'tagsThe value is a list, not a text.',
      expect.stringMatching(/^checkout buttonA new key starts with a letter/),
    ]);
    expect(labels()).toEqual(['Cancel', 'Import']);
    expect(buttons()[1].disabled).toBe(true);
    expect(element.querySelector('[role=tab]')).toBeNull();
  });

  it.each([
    ['no JSON', '{ "a": '],
    ['a list', '["a"]'],
  ])('refuses a file that is %s', async (_, content) => {
    const { choose, checkImport, text } = setup();
    await choose(content);
    expect(text()).toContain('1 problem. Nothing can be imported until it is fixed in the file. It is not a JSON file of keys and texts.');
    expect(checkImport).not.toHaveBeenCalled();
  });

  it('says there is nothing to import, with only Close', async () => {
    const { choose, labels, text } = setup();
    await choose({ k1: 'A', k2: 'B' });
    expect(text()).toContain('Nothing to import: all 2 keys already have these German values.');
    expect(labels()).toEqual(['Close']);
    await choose({ k1: 'A' });
    expect(text()).toContain('Nothing to import: its key already has this German value.');
    await choose({ k1: '' });
    expect(text()).toContain('Nothing to import: the file has no texts.');
    expect(text()).toContain('1 key without a text is left out.');
  });

  it('refuses another type and a file over 5 MB, until another one is chosen', async () => {
    const { component, choose, text, checkImport } = setup({ added: ['k1'] });
    await choose('PK', 'de.zip');
    expect(text()).toContain('Expected a JSON file (*.json).');

    const large = new File(['{}'], 'de.json');
    Object.defineProperty(large, 'size', { value: REQUEST_MAX_BYTES + 1 });
    await component.choose(large);
    expect(component.fileError()).toBe('size');

    // Under the limit as a nested file, over it with every key written out.
    const group = 'g'.repeat(100);
    await choose({ [group]: Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [`k${i}`, 'x'])) });
    expect(component.fileError()).toBe('texts-size');
    expect(text()).toContain("The file's keys and texts are larger than 5 MB.");
    expect(text()).toContain('npx @localess/cli translation push');
    // Small, but more keys than one request may hold.
    await choose(Object.fromEntries(Array.from({ length: 100_000 }, (_, i) => [`k${i}`, 'x'])));
    expect(component.fileError()).toBe('keys');
    expect(text()).toContain('The file has more than 100,000 keys. Import it in several files.');
    expect(checkImport).not.toHaveBeenCalled();

    await choose({ k1: 'Neu' });
    expect(component.fileError()).toBeUndefined();
    expect(component.importing()).toBe(1);
  });

  it('shows why the comparison failed, and tries again', async () => {
    let calls = 0;
    const { component, choose, text, update } = setup(
      new Observable(subscriber => {
        if (++calls === 1) subscriber.error(new HttpErrorResponse({ status: 500 }));
        else subscriber.next({ ...NOTHING, added: ['k1'] });
      }),
    );
    await choose({ k1: 'Neu' });
    expect(text()).toContain('The file can not be compared with the space.');
    component.tryAgain();
    await update();
    expect(text()).not.toContain('can not be compared');
    expect(component.importing()).toBe(1);
  });

  it('takes a file dropped anywhere on the dialog, also when it has one already', async () => {
    const { component, choose, element, update } = setup({ added: ['k1'] });
    await choose({ k1: 'Neu' });
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: [new File(['{ "k1": "Anders" }'], 'en.json')] } });
    element.querySelector('hlm-dialog-footer')!.dispatchEvent(event);
    // Not prevented, the browser would open the file in place of the app.
    expect(event.defaultPrevented).toBe(true);
    await update();
    expect(component.file()?.name).toBe('en.json');
    expect(component.form.value.locale).toBe('en');
  });

  it('takes a dropped file, and the same file again after a correction', async () => {
    const { component, element } = setup();
    const choose = vi.spyOn(component, 'choose').mockResolvedValue();
    const file = new File(['{}'], 'de.json');
    component.onFilesDropped([file, new File([], 'b.json')]);
    component.onFilesDropped([]);
    expect(choose).toHaveBeenCalledExactlyOnceWith(file);

    const input = element.querySelector<HTMLInputElement>('input[type=file]')!;
    const set = vi.fn();
    Object.defineProperty(input, 'files', { value: [file] });
    Object.defineProperty(input, 'value', { set, get: () => '' });
    input.dispatchEvent(new Event('change'));
    expect(choose).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenCalledWith('');
  });
});
