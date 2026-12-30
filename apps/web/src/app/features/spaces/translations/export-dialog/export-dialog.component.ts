import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslationService } from '@core/services/translation.service';
import { nestTranslations, TranslationFileFormat } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideCloudDownload } from '@ng-icons/lucide';
import { LocaleIconComponent } from '@shared/components/locale-icon';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmRadioGroupImports } from '@spartan-ng/helm/radio-group';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { catchError, map, of, startWith, switchMap } from 'rxjs';

import { ExportDialogContext, ExportDialogResult } from './export-dialog.model';

/** How many of the keys a nested file leaves out are named. */
const DROPPED_SHOWN = 10;

type Texts = { status: 'reading' } | { status: 'failed' } | { status: 'done'; values: Record<string, string> };

const count = (value: number): string => value.toLocaleString('en-US');

@Component({
  selector: 'll-translation-export-dialog',
  templateUrl: './export-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [
    HlmDialogImports,
    ReactiveFormsModule,
    HlmButtonImports,
    HlmCheckboxImports,
    HlmFieldImports,
    HlmIconImports,
    HlmRadioGroupImports,
    HlmSelectImports,
    HlmSpinnerImports,
    LocaleIconComponent,
  ],
  providers: [provideIcons({ lucideCloudDownload })],
})
export class ExportDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly translationService = inject(TranslationService);
  private readonly dialogRef = inject<BrnDialogRef<ExportDialogResult>>(BrnDialogRef);

  /** Required: the locale picker is built from it. */
  readonly context = injectBrnDialogContext<ExportDialogContext>();

  readonly form = this.fb.group({
    locale: this.fb.control<string | null>(null, [Validators.required]),
    format: this.fb.nonNullable.control<TranslationFileFormat>('flat'),
    missing: this.fb.nonNullable.control(true),
  });
  private readonly value = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), {
    initialValue: this.form.getRawValue(),
  });

  /** Every key of the space with its text in the chosen locale, `''` without one. */
  private readonly texts = toSignal(
    this.form.controls.locale.valueChanges.pipe(
      switchMap(locale =>
        locale
          ? this.translationService.exportLocale(this.context.spaceId, locale).pipe(
              map((values): Texts => ({ status: 'done', values })),
              // Exported all the same: the download says what is wrong then.
              catchError(() => of<Texts>({ status: 'failed' })),
              startWith<Texts>({ status: 'reading' }),
            )
          : of(undefined),
      ),
    ),
  );
  protected readonly reading = computed(() => this.texts()?.status === 'reading');
  /** How many keys the space has, and how many of them have no text in the locale; undefined until known. */
  protected readonly counts = computed(() => {
    const texts = this.texts();
    if (texts?.status !== 'done') return undefined;
    const values = Object.values(texts.values);
    return { total: values.length, missing: values.filter(it => !it).length };
  });
  private readonly missing = computed(() => this.value().missing && !!this.counts()?.missing);

  /** The keys a nested file leaves out: those that are a text and a group at once. */
  private readonly dropped = computed(() => {
    const texts = this.texts();
    if (texts?.status !== 'done' || this.value().format !== 'nested') return [];
    const exported = Object.entries(texts.values).filter(([, text]) => text || this.missing());
    return nestTranslations(Object.fromEntries(exported)).dropped;
  });
  protected readonly droppedKeys = computed(() => {
    const dropped = this.dropped();
    if (!dropped.length) return undefined;
    return { total: dropped.length, shown: dropped.slice(0, DROPPED_SHOWN), more: Math.max(0, dropped.length - DROPPED_SHOWN) };
  });

  /** How many keys the file has; undefined until known. */
  protected readonly exporting = computed(() => {
    const counts = this.counts();
    return counts && counts.total - (this.missing() ? 0 : counts.missing) - this.dropped().length;
  });
  protected readonly exportLabel = computed(() => {
    const exporting = this.exporting();
    return exporting ? `Export ${count(exporting)} ${exporting === 1 ? 'key' : 'keys'}` : 'Export';
  });
  /** "9 of 12 keys have a text in German." */
  protected readonly summary = computed(() => {
    const counts = this.counts();
    if (!counts) return undefined;
    if (!counts.total) return 'The space has no keys yet.';
    const locale = this.localeItemToString(this.value().locale ?? '');
    const found = counts.total - counts.missing;
    if (counts.total === 1) return `The only key has ${found ? 'a' : 'no'} text in ${locale}.`;
    if (!counts.missing) return `All ${count(counts.total)} keys have a text in ${locale}.`;
    return `${count(found)} of ${count(counts.total)} keys ${found === 1 ? 'has' : 'have'} a text in ${locale}.`;
  });

  protected readonly count = count;

  protected readonly localeItemToString = (value: string): string => {
    return this.context.locales.find(l => l.id === value)?.name ?? value;
  };

  save(): void {
    const { locale, format } = this.form.getRawValue();
    if (locale) this.dialogRef.close({ locale, format, missing: this.missing() });
  }
}
