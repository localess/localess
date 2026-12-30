import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  OnInit,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { NotificationService } from '@core/services/notification.service';
import { SpaceTokenService } from '@core/services/space-token.service';
import { TranslateService } from '@core/services/translate.service';
import { TranslateLocaleService } from '@core/services/translate-locale.service';
import { TranslationService } from '@core/services/translation.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { translateErrorMessage } from '@core/utils/translate-error';
import { CONTENT_DEFAULT_LOCALE, Locale, Translation, TranslationCreate } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCloudDownload,
  lucideEarth,
  lucideEllipsisVertical,
  lucideExternalLink,
  lucideLanguages,
  lucideLayoutList,
  lucideListTree,
  lucidePencil,
  lucidePlus,
  lucideUpload,
  lucideUploadCloud,
} from '@ng-icons/lucide';
import { DIALOG_WIDTH_SM } from '@shared/components/dialog/dialog-width';
import { LocaleIconComponent } from '@shared/components/locale-icon';
import {
  TranslateLocaleDialogComponent,
  TranslateLocaleDialogContext,
  TranslateLocaleDialogResult,
} from '@shared/components/translate-locale-dialog';
import { HasRolePipe } from '@shared/pipes/has-role.pipe';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmToggleGroupImports } from '@spartan-ng/helm/toggle-group';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { saveAs } from 'file-saver-es';
import { forkJoin, of } from 'rxjs';
import { catchError, filter, map, switchMap, take } from 'rxjs/operators';

import { AddDialogComponent, AddDialogContext, AddDialogResult } from './add-dialog';
import { ExportDialogComponent } from './export-dialog/export-dialog.component';
import { ExportDialogContext, ExportDialogResult } from './export-dialog/export-dialog.model';
import { ImportDialogComponent } from './import-dialog/import-dialog.component';
import { ImportDialogContext } from './import-dialog/import-dialog.model';
import { TranslationDetailComponent } from './shared/components/translation-detail/translation-detail.component';
import { TranslationFilterComponent, TranslationFilterCriteria } from './shared/components/translation-filter/translation-filter.component';
import { TranslationListComponent } from './shared/components/translation-list/translation-list.component';

@Component({
  selector: 'll-translations',
  templateUrl: './translations.component.html',
  styleUrls: ['./translations.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The window below the app header (h-12): the columns take what the toolbar and filter leave.
  host: { class: 'flex h-[calc(100svh-3rem)] flex-col' },
  imports: [
    CommonModule,
    HasRolePipe,
    TranslationFilterComponent,
    TranslationListComponent,
    TranslationDetailComponent,
    HlmButtonImports,
    HlmIconImports,
    HlmTooltipImports,
    HlmDropdownMenuImports,
    HlmToggleGroupImports,
    HlmProgressImports,
    HlmSpinnerImports,
    LocaleIconComponent,
  ],
  providers: [
    provideIcons({
      lucidePlus,
      lucideEllipsisVertical,
      lucideCloudDownload,
      lucideUploadCloud,
      lucideUpload,
      lucideEarth,
      lucideExternalLink,
      lucideLayoutList,
      lucideListTree,
      lucidePencil,
      lucideLanguages,
    }),
  ],
})
export class TranslationsComponent implements OnInit {
  private readonly translationService = inject(TranslationService);
  protected readonly translateLocale = inject(TranslateLocaleService);
  private readonly notificationService = inject(NotificationService);
  private readonly dialog = inject(HlmDialogService);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly translateService = inject(TranslateService);
  private readonly spaceTokenService = inject(SpaceTokenService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  // Input
  spaceId = input.required<string>();
  /** `?key=home.title&locale=de` opens that key, to edit that locale (the list Translate Locale leaves links here). */
  readonly key = input<string>();
  readonly locale = input<string>();

  selectedSpace = computed(() => this.spaceStore.selectedSpace());
  // Locales
  availableLocales = computed(() => {
    const defaultLocale = this.spaceStore.defaultLocale();
    if (defaultLocale) {
      return this.spaceStore.locales().map(locale => {
        if (locale.id === defaultLocale.id) {
          return {
            id: locale.id,
            name: `${locale.name} (${CONTENT_DEFAULT_LOCALE.name})`,
          };
        }
        return locale;
      });
    }
    return [];
  });

  /** Every label of the space's translations (the filter's choices), from the server. */
  allLabels = signal<string[]>([]);
  /** Whether a key is taken, for the add and rename dialogs (exactly: the server's rule). */
  readonly isKeyTaken = (key: string) => this.translationService.isKeyTaken(this.spaceId(), key);

  // Filter state, fed by TranslationFilterComponent
  currentLocale = signal('');
  filterCriteria = signal<TranslationFilterCriteria | undefined>(undefined);

  selectedTranslation = signal<Translation | undefined>(undefined);

  //Loadings
  isLoading = signal(true);
  isPublishLoading = signal(false);
  isLocaleUpdateLoading = signal(false);

  translationUpdateId = signal<string | undefined>(undefined);

  private destroyRef = inject(DestroyRef);
  // Local Settings
  settingsStore = inject(LocalSettingsStore);
  spaceStore = inject(SpaceStore);

  /** The selected translation's id: the detail panel reads it again whenever it changes. */
  private readonly selectedId = signal<string | undefined>(undefined);
  private readonly selectedId$ = toObservable(this.selectedId);
  /** The first key the list or tree shows: selected whenever nothing is (at the start, after a delete). */
  private readonly firstShown = signal<Translation | undefined>(undefined);
  /** The key that was selected and is gone (deleted): not selected again while the list still shows it. */
  private readonly missingId = signal<string | undefined>(undefined);
  /** The selected key doesn't match the filter: it stays in the editor, which says so. */
  readonly selectedOutsideFilter = signal(false);
  /** The locale the link that opened the key asked for. */
  readonly openLocale = signal<Locale | undefined>(undefined);

  constructor() {
    effect(() => {
      const first = this.firstShown();
      if (this.selectedId() !== undefined || !first || first.id === this.missingId()) return;
      untracked(() => this.selectTranslation(first));
    });
    effect(() => {
      const key = this.key();
      if (key) untracked(() => this.openKey(key, this.locale()));
    });
  }

  ngOnInit(): void {
    this.translationService
      .findLabels(this.spaceId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: labels => this.allLabels.set(labels), error: () => this.allLabels.set([]) });
    // The detail panel follows the selected translation: an edit (here or by someone else) shows at once; a deleted one
    // clears the panel.
    this.selectedId$
      .pipe(
        switchMap(id =>
          id === undefined
            ? of({ id, translation: undefined })
            : this.translationService.findOne(this.spaceId(), id).pipe(
                map(translation => ({ id, translation })),
                catchError(() => of({ id, translation: undefined })),
              ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ id, translation }) => {
        this.selectedTranslation.set(translation);
        if (translation || id === undefined) return;
        this.missingId.set(id);
        this.selectedId.set(undefined);
      });
    this.isLoading.set(false);
  }

  /** The first key the list or tree shows changed: it is selected when nothing is. */
  onFirstTranslation(translation: Translation | undefined): void {
    this.firstShown.set(translation);
  }

  publish(): void {
    this.isPublishLoading.set(true);
    this.translationService.publish(this.spaceId()).subscribe({
      next: () => {
        this.notificationService.success('Translations have been published.');
      },
      error: () => {
        this.notificationService.error('Translations can not be published.');
        this.stopPublishLoading();
      },
      complete: () => this.stopPublishLoading(),
    });
  }

  /** After a publish, failed or not (an error ends the request without `complete`): Publish works again. */
  private stopPublishLoading(): void {
    setTimeout(() => {
      this.isPublishLoading.set(false);
      this.cd.markForCheck();
    }, 1000);
  }

  openAddDialog(): void {
    const defaultLocale = this.spaceStore.defaultLocale();
    if (!defaultLocale) return;
    const spaceLocales = this.spaceStore.locales();
    // A locale that could not be auto-translated is left empty; the first reason is reported once, after the save.
    let autoTranslateError: unknown;
    this.dialog
      .open<AddDialogResult, AddDialogContext>(AddDialogComponent, {
        context: {
          isKeyTaken: this.isKeyTaken,
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
        // Resolve every locale value client-side (fallback + optional auto-translated locales)
        // BEFORE writing anything, so `create()` performs a single request with all
        // required locale fields already populated — no follow-up per-locale saves.
        switchMap(it => {
          const locales: Record<string, string> = { [defaultLocale.id]: it!.value };
          const otherLocales = spaceLocales.filter(locale => locale.id !== defaultLocale.id);
          if (!it!.autoTranslate || otherLocales.length === 0) {
            return of({ it: it!, locales });
          }
          return forkJoin(
            otherLocales.map(locale =>
              this.translateService
                .translate(this.spaceId(), {
                  content: it!.value,
                  sourceLocale: defaultLocale.id,
                  targetLocale: locale.id,
                })
                .pipe(
                  map(value => ({ localeId: locale.id, value })),
                  catchError((err: unknown) => {
                    console.error(err);
                    autoTranslateError ??= err;
                    return of(null);
                  }),
                ),
            ),
          ).pipe(
            map(results => {
              for (const result of results) {
                if (result) locales[result.localeId] = result.value;
              }
              return { it: it!, locales };
            }),
          );
        }),
        switchMap(({ it, locales }) => {
          const tc: TranslationCreate = {
            key: it.key,
            locales,
            labels: it.labels,
            description: it.description,
          };
          return this.translationService.create(this.spaceId(), tc);
        }),
      )
      .subscribe({
        next: () => {
          this.notificationService.success('Translation has been added.');
          if (autoTranslateError !== undefined) {
            this.notificationService.error(translateErrorMessage(autoTranslateError, 'Some locales could not be auto-translated.'));
          }
        },
        error: () => {
          this.notificationService.error('Translation can not be added.');
        },
      });
  }

  /** One locale from a JSON file; the dialog shows what would change, saves it and says so. */
  openImportDialog(locales: Locale[]): void {
    this.dialog.open<void, ImportDialogContext>(ImportDialogComponent, {
      context: { spaceId: this.spaceId(), locales },
      contentClass: DIALOG_WIDTH_SM,
    });
  }

  /** One locale as a JSON file, downloaded at once. */
  openExportDialog(locales: Locale[]): void {
    this.dialog
      .open<ExportDialogResult, ExportDialogContext>(ExportDialogComponent, {
        context: { spaceId: this.spaceId(), locales },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
      )
      .subscribe(({ locale, format, missing }) =>
        saveAs(this.translationService.exportLocaleUrl(this.spaceId(), locale, format, missing), `${locale}.json`),
      );
  }

  /** Every key into one locale; this tab runs it, whatever page is open (`TranslateLocaleService`). */
  openTranslateLocaleDialog(locales: Locale[]): void {
    this.dialog
      .open<TranslateLocaleDialogResult, TranslateLocaleDialogContext>(TranslateLocaleDialogComponent, {
        context: {
          mode: 'save',
          locales,
          defaultLocale: this.spaceStore.defaultLocale(),
          selectedLocale: this.currentLocale() || undefined,
        },
        contentClass: DIALOG_WIDTH_SM,
      })
      .closed$.pipe(
        take(1),
        filter(it => it !== undefined),
      )
      .subscribe(({ sourceLocale, targetLocale, overwrite }) =>
        this.translateLocale.start(this.spaceId(), { sourceLocale, targetLocale, overwrite }),
      );
  }

  /** Selects a key by its name. The parameters leave the URL at once: the same link works again, and a reload doesn't repeat it. */
  private openKey(key: string, localeId: string | undefined): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    this.translationService
      .findByKey(this.spaceId(), key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: translation => {
          if (!translation) {
            this.notificationService.info(`The key "${key}" no longer exists.`);
            return;
          }
          const locale = this.availableLocales().find(it => it.id === localeId);
          this.openLocale.set(locale && { ...locale });
          this.selectTranslation(translation);
        },
        error: () => this.notificationService.error('Translation can not be opened.'),
      });
  }

  selectTranslation(translation: Translation): void {
    this.selectedTranslation.set(translation);
    this.selectedId.set(translation.id);
  }

  updateLocale(transaction: Translation, locale: Locale, value: string): void {
    this.isLocaleUpdateLoading.set(true);
    this.translationUpdateId.set(transaction.id);
    this.translationService.updateLocale(this.spaceId(), transaction.id, locale.id, value).subscribe({
      next: () => {
        this.notificationService.success('Translation has been updated.');
      },
      error: () => {
        this.notificationService.error('Translation can not be updated.');
        this.stopLocaleUpdateLoading();
      },
      complete: () => this.stopLocaleUpdateLoading(),
    });
  }

  /** After a value save, failed or not (an error ends the request without `complete`). */
  private stopLocaleUpdateLoading(): void {
    setTimeout(() => {
      this.isLocaleUpdateLoading.set(false);
      this.translationUpdateId.set(undefined);
      this.cd.markForCheck();
    }, 1000);
  }

  openApiV1InNewTab(locale: string, token: string, version?: 'draft'): void {
    const url = new URL(`${location.origin}/api/cdn/v1/spaces/${this.spaceId()}/translations/${locale}`);
    if (version) {
      url.searchParams.set('version', version);
    }
    url.searchParams.set('token', token);
    window.open(url, '_blank');
  }

  openDraftV1InNewTab(locale: string): void {
    this.withTemporaryToken(token => this.openApiV1InNewTab(locale, token, 'draft'));
  }

  openPublishedV1InNewTab(locale: string): void {
    this.withTemporaryToken(token => this.openApiV1InNewTab(locale, token));
  }

  /** Calls `open` with the user's temporary token; a toast when there is none. */
  private withTemporaryToken(open: (token: string) => void): void {
    this.spaceTokenService.temporaryToken(this.spaceId()).subscribe({
      next: open,
      error: () => this.notificationService.error('The link could not be opened'),
    });
  }
}
