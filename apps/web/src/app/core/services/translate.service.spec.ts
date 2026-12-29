import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TranslateBatchData } from '@localess/shared';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';

import { TranslateService, TranslateStepsResult } from './translate.service';

describe('TranslateService', () => {
  let http: HttpTestingController;

  function setup() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(TranslateService);
  }

  afterEach(() => http.verify());

  it('translate() posts one string and resolves to the translated content', async () => {
    const service = setup();
    const result = firstValueFrom(
      service.translate('s1', { content: '<p>Hello</p>', sourceLocale: 'en', targetLocale: 'de', format: 'html' }),
    );
    const request = http.expectOne({ method: 'POST', url: '/api/app/spaces/s1/translate' });
    expect(request.request.body).toEqual({ sourceLocale: 'en', targetLocale: 'de', content: '<p>Hello</p>', format: 'html' });
    request.flush({ content: '<p>Hallo</p>' });
    expect(await result).toBe('<p>Hallo</p>');
  });

  it('translate() omits the format when not given', async () => {
    const service = setup();
    const result = firstValueFrom(service.translate('s1', { content: 'Hello', sourceLocale: 'en', targetLocale: 'de' }));
    const request = http.expectOne({ method: 'POST', url: '/api/app/spaces/s1/translate' });
    expect(request.request.body).toEqual({ sourceLocale: 'en', targetLocale: 'de', content: 'Hello' });
    request.flush({ content: 'Hallo' });
    expect(await result).toBe('Hallo');
  });

  it('translateBatch() posts the items and returns the batch result', async () => {
    const service = setup();
    const items = [{ id: 'a', content: 'Hello', format: 'text' as const }];
    const result = firstValueFrom(service.translateBatch('s1', { sourceLocale: 'en', targetLocale: 'de', items }));
    const request = http.expectOne({ method: 'POST', url: '/api/app/spaces/s1/translate' });
    expect(request.request.body).toEqual({ sourceLocale: 'en', targetLocale: 'de', items });
    const response = { items: [{ id: 'a', content: 'Hallo' }], failed: [] };
    request.flush(response);
    expect(await result).toEqual(response);
  });

  describe('translateInSteps()', () => {
    const url = '/api/app/spaces/s1/translate';
    const items = (count: number, content = 'x') => Array.from({ length: count }, (_, i) => ({ id: `${i}`, content }));
    const data = (count: number, content?: string) => ({ sourceLocale: 'en', targetLocale: 'de', items: items(count, content) });
    const answer = (failed = false) => {
      const request = http.expectOne({ method: 'POST', url });
      const ids = (request.request.body as TranslateBatchData).items.map(it => it.id);
      request.flush(
        failed
          ? { items: [], failed: ids.map(id => ({ id, reason: 'no' })) }
          : { items: ids.map(id => ({ id, content: 'y' })), failed: [] },
      );
      return ids.length;
    };
    function run(service: TranslateService, count: number, cancelled = () => false, content?: string) {
      const results: TranslateStepsResult[] = [];
      let completed = false;
      service
        .translateInSteps('s1', data(count, content), cancelled)
        .subscribe({ next: it => results.push(it), complete: () => (completed = true) });
      return { results, completed: () => completed };
    }

    it('sends 50 items at a time, one request after the other, and adds up what they answer', () => {
      const { results, completed } = run(setup(), 120);
      expect([answer(), answer(), answer()]).toEqual([50, 50, 20]);
      expect(results.map(it => [it.done, it.items.length])).toEqual([
        [50, 50],
        [100, 100],
        [120, 120],
      ]);
      expect(completed()).toBe(true);
    });

    it('sends no more text at once than one provider request takes', () => {
      run(setup(), 5, () => false, 'x'.repeat(10_000));
      expect([answer(), answer(), answer()]).toEqual([2, 2, 1]);
    });

    it('starts no further step once cancelled', () => {
      let cancelled = false;
      const { results, completed } = run(setup(), 120, () => cancelled);
      cancelled = true;
      answer();
      expect(completed()).toBe(true);
      expect(results.at(-1)?.done).toBe(50);
    });

    it('ends with the error, keeping what was translated before', () => {
      const { results, completed } = run(setup(), 120);
      answer();
      http.expectOne({ url }).flush({ message: 'quota' }, { status: 424, statusText: 'Failed Dependency' });
      expect(completed()).toBe(true);
      expect(results.at(-1)).toMatchObject({ done: 50, error: { status: 424 } });
      expect(results.at(-1)?.items).toHaveLength(50);
    });

    it('gives up after three steps that translated nothing', () => {
      const { results } = run(setup(), 500);
      for (let i = 0; i < 3; i++) answer(true);
      expect(results.at(-1)).toMatchObject({ done: 150, items: [] });
    });

    it('sends a step again when the server went away under it', async () => {
      vi.useFakeTimers();
      const { results } = run(setup(), 10);
      http.expectOne({ url }).flush('', { status: 502, statusText: 'Bad Gateway' });
      http.expectNone({ url });
      await vi.advanceTimersByTimeAsync(2_000);
      answer();
      expect(results).toMatchObject([{ done: 10 }]);
      expect(results[0].error).toBeUndefined();
      vi.useRealTimers();
    });
  });
});
