import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateLocaleRun, TranslateLocaleService } from '@core/services/translate-locale.service';
import { vi } from 'vitest';

import { TranslateLocaleProgressComponent } from './translate-locale-progress.component';

describe('TranslateLocaleProgressComponent', () => {
  const run = signal<TranslateLocaleRun | undefined>(undefined);
  const cancel = vi.fn();
  const dismiss = vi.fn();
  const running: TranslateLocaleRun = {
    spaceId: 's1',
    sourceLocale: 'en',
    targetLocale: 'de',
    status: 'running',
    translated: 1200,
    processed: 1200,
    total: 5000,
    failed: [],
    placeholders: [],
  };

  function setup(value: TranslateLocaleRun | undefined) {
    run.set(value);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: TranslateLocaleService, useValue: { run, percent: signal(24), cancel, dismiss } }],
    });
    const fixture = TestBed.createComponent(TranslateLocaleProgressComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="translate-locale"]');
  }
  const button = (name: string) => [...document.querySelectorAll('button')].find(it => it.textContent?.trim() === name)!;

  beforeEach(() => vi.clearAllMocks());

  it('shows nothing while none runs', () => {
    expect(setup(undefined)).toBeNull();
  });

  it('shows how far it got, and cancels it', async () => {
    const pill = setup(running)!;
    expect(pill.textContent?.replace(/\s+/g, ' ')).toMatch(/Translating ?1,200 \/ 5,000/);
    pill.click();
    await vi.waitFor(() => expect(button('Cancel')).toBeDefined());
    expect(document.body.textContent).toContain('en → de');
    button('Cancel').click();
    expect(cancel).toHaveBeenCalled();
  });

  it('lists the keys that could not be translated, until they are dismissed', async () => {
    const pill = setup({ ...running, status: 'ended', failed: [{ key: 'home.title', reason: 'refused' }] })!;
    expect(pill.textContent).toContain('1 failed');
    pill.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('home.title'));
    expect(document.body.textContent).toContain('refused');
    button('Dismiss').click();
    expect(dismiss).toHaveBeenCalled();
  });

  it('lists the texts to check with what changed, each a link that opens its key in the translated locale', async () => {
    const pill = setup({ ...running, status: 'ended', placeholders: [{ key: 'cart.items', missing: ['{count}'], unknown: ['{Count}'] }] })!;
    expect(pill.textContent).toContain('1 to check');
    expect(pill.textContent).not.toContain('failed');
    expect(pill.getAttribute('aria-label')).toBe('Translate Locale: texts to check');
    pill.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('1 was saved with changed placeholders:'));
    const text = document.body.textContent?.replace(/\s+/g, ' ');
    expect(text).toContain('{count} is missing.');
    expect(text).toContain('{Count} is not in the original.');
    const link = [...document.querySelectorAll('a')].find(it => it.textContent?.trim() === 'cart.items');
    expect(link?.getAttribute('href')).toBe('/features/spaces/s1/translations?key=cart.items&locale=de');
  });
});
