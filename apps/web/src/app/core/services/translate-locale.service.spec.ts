import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UserStore } from '@core/stores/user.store';
import { TranslationTranslateResult } from '@localess/shared';
import { Subject } from 'rxjs';
import { vi } from 'vitest';

import { NotificationService } from './notification.service';
import { TranslateLocaleService } from './translate-locale.service';
import { TranslationService } from './translation.service';

describe('TranslateLocaleService', () => {
  const params = { sourceLocale: 'en', targetLocale: 'de', overwrite: false };
  const activeUserId = signal<string | undefined>('u1');
  let steps: Subject<TranslationTranslateResult>[];
  const translate = vi.fn();
  const notify = { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() };

  function start() {
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslationService, useValue: { translate } },
        { provide: NotificationService, useValue: notify },
        { provide: UserStore, useValue: { activeUserId } },
      ],
    });
    const service = TestBed.inject(TranslateLocaleService);
    TestBed.tick();
    service.start('s1', params);
    return service;
  }
  /** The step under way answers. */
  const answer = (result: Partial<TranslationTranslateResult>) => {
    const step = steps.at(-1)!;
    step.next({ translated: 0, failed: [], placeholders: [], processed: 0, remaining: 0, ...result });
    step.complete();
  };
  const asksToStay = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  beforeEach(() => {
    vi.clearAllMocks();
    activeUserId.set('u1');
    steps = [];
    translate.mockImplementation(() => {
      steps.push(new Subject());
      return steps.at(-1);
    });
  });

  it('asks for one step after the other until none is left, with its progress', () => {
    const service = start();
    expect(translate.mock.calls).toEqual([['s1', params]]);
    expect(service.run()).toMatchObject({ status: 'running', processed: 0 });
    expect(service.percent()).toBeUndefined();

    answer({ translated: 50, processed: 50, remaining: 70, next: 'k50' });
    expect(translate).toHaveBeenLastCalledWith('s1', { ...params, after: 'k50' });
    expect(service.run()).toMatchObject({ processed: 50, total: 120 });
    expect(service.percent()).toBe(42);

    answer({ translated: 50, processed: 50, remaining: 20, next: 'k100' });
    answer({ translated: 20, processed: 20 });
    expect(translate).toHaveBeenCalledTimes(3);
    expect(service.run()).toBeUndefined();
    expect(notify.success).toHaveBeenCalledExactlyOnceWith('Translate Locale finished: 120 keys translated and saved.');
  });

  it('says so when nothing was missing', () => {
    start();
    answer({});
    expect(notify.success).toHaveBeenCalledWith('Nothing to translate: every key already has a translation.');
  });

  it('runs one at a time', () => {
    const service = start();
    service.start('s2', params);
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('Cancel finishes the step under way, so it tells what is saved, and starts no other', () => {
    const service = start();
    service.cancel();
    expect(service.run()?.status).toBe('cancelling');
    expect(service.running()).toBe(true);
    answer({ translated: 1, processed: 50, remaining: 70, next: 'k50' });
    expect(translate).toHaveBeenCalledTimes(1);
    expect(service.running()).toBe(false);
    expect(notify.info).toHaveBeenCalledWith('Translate Locale cancelled: 1 key translated and saved.');
  });

  it('stops when a step fails, with the reason and what was saved before', () => {
    const service = start();
    answer({ translated: 50, processed: 50, remaining: 70, next: 'k50' });
    steps.at(-1)!.error(new HttpErrorResponse({ status: 424, error: { message: 'Machine translation is unavailable.' } }));
    expect(service.run()).toBeUndefined();
    expect(notify.error).toHaveBeenCalledWith('Translate Locale failed: Machine translation is unavailable.', {
      description: '50 keys translated and saved before. Start it again for the rest.',
    });
  });

  it('keeps the keys that could not be translated until they are dismissed', () => {
    const service = start();
    answer({ translated: 1, processed: 2, failed: [{ key: 'a', reason: 'no' }] });
    expect(notify.warning).toHaveBeenCalledWith('Translate Locale finished: 1 key translated and saved, 1 could not be translated.');
    expect(service.running()).toBe(false);
    expect(service.run()).toMatchObject({ status: 'ended', failed: [{ key: 'a', reason: 'no' }] });
    service.dismiss();
    expect(service.run()).toBeUndefined();
  });

  it('keeps the texts with changed placeholders of every step, to check', () => {
    const service = start();
    const [a, b] = ['a', 'b'].map(key => ({ key, missing: ['{name}'], unknown: [] }));
    answer({ translated: 50, processed: 50, remaining: 2, next: 'k50', placeholders: [a] });
    answer({ translated: 1, processed: 2, placeholders: [b], failed: [{ key: 'c', reason: 'no' }] });
    expect(notify.warning).toHaveBeenCalledWith(
      'Translate Locale finished: 51 keys translated and saved, 1 could not be translated, 2 to check.',
    );
    expect(service.run()).toMatchObject({ spaceId: 's1', status: 'ended', placeholders: [a, b] });
    service.dismiss();
    expect(service.run()).toBeUndefined();
  });

  it('stays for the texts to check alone', () => {
    const service = start();
    answer({ translated: 1, processed: 1, placeholders: [{ key: 'a', missing: ['{name}'], unknown: [] }] });
    expect(notify.warning).toHaveBeenCalledWith('Translate Locale finished: 1 key translated and saved, 1 to check.');
    expect(service.run()?.status).toBe('ended');
  });

  it('gives up after three steps in a row that translated nothing', () => {
    start();
    for (let i = 1; i <= 3; i++) answer({ processed: 50, remaining: 500, next: `k${i}`, failed: [{ key: `k${i}`, reason: 'refused' }] });
    expect(translate).toHaveBeenCalledTimes(3);
    expect(notify.error).toHaveBeenCalledWith('Translate Locale stopped: 0 keys translated and saved. refused');
  });

  it('has the browser ask before the tab is closed or reloaded, only while it runs', () => {
    start();
    expect(asksToStay()).toBe(true);
    answer({});
    expect(asksToStay()).toBe(false);
  });

  it('ends without a word when the user signs out', () => {
    const service = start();
    const step = steps.at(-1)!;
    activeUserId.set(undefined);
    TestBed.tick();
    expect(service.run()).toBeUndefined();
    expect(step.observed).toBe(false);
    for (const say of Object.values(notify)) expect(say).not.toHaveBeenCalled();
  });
});
