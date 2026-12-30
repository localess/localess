import { DOCUMENT } from '@angular/common';
import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { NotificationService } from '@core/services/notification.service';
import { MAX_FAILED_STEPS } from '@core/services/translate.service';
import { TranslationService } from '@core/services/translation.service';
import { UserStore } from '@core/stores/user.store';
import { retryInterrupted } from '@core/utils/retry-interrupted';
import { translateErrorMessage } from '@core/utils/translate-error';
import { TranslationTranslate, TranslationTranslateResult } from '@localess/shared';
import { EMPTY, expand, Observable, Subscription } from 'rxjs';

/** A Translate Locale of the translation keys: running, or ended with keys that could not be translated or are to check. */
export interface TranslateLocaleRun {
  spaceId: string;
  sourceLocale: string;
  targetLocale: string;
  /** `cancelling`: the step under way is finished first, so what is told is what is saved. */
  status: 'running' | 'cancelling' | 'ended';
  translated: number;
  processed: number;
  /** Unknown until the first step ended. */
  total?: number;
  failed: TranslationTranslateResult['failed'];
  /** Saved with other placeholders than the original: to check. */
  placeholders: TranslationTranslateResult['placeholders'];
}

const keys = (count: number): string => `${count.toLocaleString('en-US')} ${count === 1 ? 'key' : 'keys'}`;

/**
 * Translate Locale on the Translations screen: asks the server for one step after the other (each translates and saves
 * up to 50 keys) until none is left. There is no job on the server: it runs as long as this tab is open, on whatever
 * page of the app the user is, one at a time. What a step saved stays, so starting again does the rest.
 *
 * Shown by `ll-translate-locale-progress` in the app header, and in the browser tab (TabActivityService).
 */
@Injectable({ providedIn: 'root' })
export class TranslateLocaleService {
  private readonly translationService = inject(TranslationService);
  private readonly notificationService = inject(NotificationService);
  private readonly userStore = inject(UserStore);

  private readonly state = signal<TranslateLocaleRun | undefined>(undefined);
  private subscription?: Subscription;

  readonly run = this.state.asReadonly();
  readonly running = computed(() => {
    const run = this.state();
    return run !== undefined && run.status !== 'ended';
  });
  /** In percent; undefined until the first step ended. */
  readonly percent = computed(() => {
    const run = this.state();
    return run?.total ? Math.round((run.processed / run.total) * 100) : undefined;
  });

  constructor() {
    // Closing or reloading the tab ends the run: the browser asks first.
    const window = inject(DOCUMENT).defaultView;
    const ask = (event: BeforeUnloadEvent) => {
      if (this.running()) event.preventDefault();
    };
    window?.addEventListener('beforeunload', ask);
    inject(DestroyRef).onDestroy(() => window?.removeEventListener('beforeunload', ask));
    // Signed out: it ends without a word, there is nobody to tell.
    effect(() => {
      if (this.userStore.activeUserId() === undefined) untracked(() => this.stop());
    });
  }

  /** Ignored while one runs. */
  start(spaceId: string, params: Omit<TranslationTranslate, 'after'>): void {
    if (this.running()) return;
    const { sourceLocale, targetLocale } = params;
    this.state.set({ spaceId, sourceLocale, targetLocale, status: 'running', translated: 0, processed: 0, failed: [], placeholders: [] });
    let failedSteps = 0;
    const step = (after?: string): Observable<TranslationTranslateResult> =>
      this.translationService.translate(spaceId, after ? { ...params, after } : params).pipe(retryInterrupted());
    this.subscription = step()
      .pipe(
        // `add` below has seen the result by the time `expand` asks for the next step.
        expand(result => (result.next && this.state()?.status === 'running' && failedSteps < MAX_FAILED_STEPS ? step(result.next) : EMPTY)),
      )
      .subscribe({
        next: result => {
          failedSteps = result.failed.length && !result.translated ? failedSteps + 1 : 0;
          this.add(result);
        },
        error: (error: unknown) => this.fail(translateErrorMessage(error, 'Translate Locale failed.')),
        complete: () => this.end(),
      });
  }

  /** Stops after the step under way. */
  cancel(): void {
    this.state.update(run => (run?.status === 'running' ? { ...run, status: 'cancelling' } : run));
  }

  /** Forgets the keys a run could not translate, and those to check. */
  dismiss(): void {
    if (!this.running()) this.state.set(undefined);
  }

  private add(result: TranslationTranslateResult): void {
    this.state.update(run => {
      if (!run) return run;
      const processed = run.processed + result.processed;
      return {
        ...run,
        translated: run.translated + result.translated,
        processed,
        // Keys may be added or removed meanwhile: what is left is the server's word.
        total: processed + result.remaining,
        failed: [...run.failed, ...result.failed],
        placeholders: [...run.placeholders, ...result.placeholders],
      };
    });
  }

  private end(): void {
    const run = this.state();
    if (!run) return;
    const { translated, failed, placeholders, processed, total = 0, status } = run;
    this.close();
    const done = `${keys(translated)} translated and saved`;
    if (processed < total && status === 'running') {
      this.notificationService.error(`Translate Locale stopped: ${done}. ${failed.at(-1)?.reason ?? ''}`.trim());
    } else if (processed < total) {
      this.notificationService.info(`Translate Locale cancelled: ${done}.`);
    } else if (failed.length || placeholders.length) {
      const left = [
        ...(failed.length ? [`${failed.length.toLocaleString('en-US')} could not be translated`] : []),
        ...(placeholders.length ? [`${placeholders.length.toLocaleString('en-US')} to check`] : []),
      ];
      this.notificationService.warning(`Translate Locale finished: ${[done, ...left].join(', ')}.`);
    } else if (translated) {
      this.notificationService.success(`Translate Locale finished: ${done}.`);
    } else {
      this.notificationService.success('Nothing to translate: every key already has a translation.');
    }
  }

  private fail(message: string): void {
    const translated = this.state()?.translated ?? 0;
    this.close();
    this.notificationService.error(
      message,
      translated ? { description: `${keys(translated)} translated and saved before. Start it again for the rest.` } : undefined,
    );
  }

  /** The run is over; it stays listed only for the keys it could not translate and those to check. */
  private close(): void {
    this.subscription = undefined;
    this.state.update(run => (run?.failed.length || run?.placeholders.length ? { ...run, status: 'ended' } : undefined));
  }

  private stop(): void {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
    this.state.set(undefined);
  }
}
