import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateLocaleRun, TranslateLocaleService } from '@core/services/translate-locale.service';
import { vi } from 'vitest';

import { TranslateLocaleProgressComponent } from './translate-locale-progress.component';

describe('TranslateLocaleProgressComponent', () => {
  const run = signal<TranslateLocaleRun | undefined>(undefined);
  const cancel = vi.fn();
  const dismiss = vi.fn();
  const running: TranslateLocaleRun = {
    sourceLocale: 'en',
    targetLocale: 'de',
    status: 'running',
    translated: 1200,
    processed: 1200,
    total: 5000,
    failed: [],
  };

  function setup(value: TranslateLocaleRun | undefined) {
    run.set(value);
    TestBed.configureTestingModule({
      providers: [{ provide: TranslateLocaleService, useValue: { run, percent: signal(24), cancel, dismiss } }],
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
});
