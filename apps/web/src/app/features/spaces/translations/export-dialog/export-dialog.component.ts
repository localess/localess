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
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmRadioGroupImports } from '@spartan-ng/helm/radio-group';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { catchError, map, Observable, of, startWith, switchMap } from 'rxjs';

import { ExportDialogContext, ExportDialogResult } from './export-dialog.model';

/** How many of the keys a nested file leaves out are named. */
const DROPPED_SHOWN = 10;

@Component({
  selector: 'll-translation-export-dialog',
  templateUrl: './export-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [
    HlmDialogImports,
    ReactiveFormsModule,
    HlmButtonImports,
    HlmFieldImports,
    HlmIconImports,
    HlmRadioGroupImports,
    HlmSelectImports,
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

  form = this.fb.group({
    locale: this.fb.control<string | null>(null, [Validators.required]),
    format: this.fb.nonNullable.control<TranslationFileFormat>('flat'),
  });

  /**
   * The keys a nested file of the chosen locale leaves out: those that are a text and a group at once. None when they
   * can't be read: the export says what is wrong then.
   */
  private readonly dropped = toSignal(
    this.form.valueChanges.pipe(
      switchMap(({ locale, format }): Observable<string[]> => {
        if (!locale || format !== 'nested') return of([]);
        return this.translationService.exportLocale(this.context.spaceId, locale).pipe(
          map(values => nestTranslations(values).dropped),
          catchError(() => of([])),
          startWith([]),
        );
      }),
    ),
    { initialValue: [] },
  );
  protected readonly droppedKeys = computed(() => {
    const dropped = this.dropped();
    if (!dropped.length) return undefined;
    return { total: dropped.length, shown: dropped.slice(0, DROPPED_SHOWN), more: Math.max(0, dropped.length - DROPPED_SHOWN) };
  });

  protected readonly localeItemToString = (value: string): string => {
    return this.context.locales.find(l => l.id === value)?.name ?? value;
  };

  save(): void {
    const { locale, format } = this.form.getRawValue();
    if (locale) this.dialogRef.close({ locale, format });
  }
}
