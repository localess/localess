import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { retryInterrupted } from '@core/utils/retry-interrupted';
import {
  TRANSLATE_REQUEST_LENGTH,
  TRANSLATE_STEP_SIZE,
  TranslateBatchData,
  TranslateBatchResult,
  TranslateData,
  TranslateItem,
  TranslateSingleData,
  TranslateTextResult,
} from '@localess/shared';
import { catchError, concatMap, defer, EMPTY, from, map, Observable, of, scan, tap } from 'rxjs';

/** After so many steps in a row that translated nothing, a run stops. */
export const MAX_FAILED_STEPS = 3;

/** What `translateInSteps` got so far. */
export interface TranslateStepsResult extends TranslateBatchResult {
  /** Items gone through, translated or not. */
  done: number;
  /** Why it stopped before the end. */
  error?: unknown;
}

/** As many items as one step takes: `TRANSLATE_STEP_SIZE`, and no more text than one provider request (one longer item goes alone). */
function toSteps(items: TranslateItem[]): TranslateItem[][] {
  const steps: TranslateItem[][] = [];
  let length = 0;
  for (const item of items) {
    const step = steps.at(-1);
    if (step && step.length < TRANSLATE_STEP_SIZE && length + item.content.length <= TRANSLATE_REQUEST_LENGTH) {
      step.push(item);
      length += item.content.length;
    } else {
      steps.push([item]);
      length = item.content.length;
    }
  }
  return steps;
}

/** Machine translation (`POST /api/app/spaces/:spaceId/translate`, the server's `TranslateController`). */
@Injectable({ providedIn: 'root' })
export class TranslateService {
  private readonly http = inject(HttpClient);

  /** One text, or with `items` many in one call (batch mode on the same endpoint); `translate` and `translateBatch` fill the body. */
  translateText(spaceId: string, body: TranslateSingleData): Observable<TranslateTextResult>;
  translateText(spaceId: string, body: TranslateBatchData): Observable<TranslateBatchResult>;
  translateText(spaceId: string, body: TranslateData): Observable<TranslateTextResult | TranslateBatchResult> {
    return this.http.post<TranslateTextResult | TranslateBatchResult>(`/api/app/spaces/${spaceId}/translate`, body);
  }

  translate(spaceId: string, data: TranslateSingleData): Observable<string> {
    const body: TranslateSingleData = { sourceLocale: data.sourceLocale, targetLocale: data.targetLocale, content: data.content };
    if (data.format) {
      body.format = data.format;
    }
    return this.translateText(spaceId, body).pipe(map(it => it.content));
  }

  /** Translate many fields in one call: passing `items` selects batch mode on the same endpoint. */
  translateBatch(spaceId: string, data: TranslateBatchData): Observable<TranslateBatchResult> {
    return this.translateText(spaceId, {
      sourceLocale: data.sourceLocale,
      targetLocale: data.targetLocale,
      items: data.items,
    });
  }

  /**
   * Translate many fields step by step, each a request of its own: short ones no proxy cuts off, with a progress to show.
   * Emits everything so far after each step. It never fails: a step that does ends it, with `error` beside what the
   * steps before it translated. Once `cancelled` answers true, no further step starts.
   */
  translateInSteps(spaceId: string, data: TranslateBatchData, cancelled: () => boolean): Observable<TranslateStepsResult> {
    // After several steps in a row that translated nothing, the next ones would not either.
    let failedSteps = 0;
    return from(toSteps(data.items)).pipe(
      concatMap(items =>
        defer(() =>
          cancelled() || failedSteps >= MAX_FAILED_STEPS
            ? EMPTY
            : this.translateBatch(spaceId, { ...data, items }).pipe(retryInterrupted()),
        ).pipe(
          tap(result => (failedSteps = result.items.length ? 0 : failedSteps + 1)),
          map((result): TranslateStepsResult => ({ ...result, done: items.length })),
        ),
      ),
      catchError((error: unknown) => of<TranslateStepsResult>({ items: [], failed: [], done: 0, error })),
      scan((all, step) => ({
        items: [...all.items, ...step.items],
        failed: [...all.failed, ...step.failed],
        done: all.done + step.done,
        error: step.error,
      })),
    );
  }
}
