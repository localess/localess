import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { provideIcons } from '@ng-icons/core';
import { lucideUpload, lucideUploadCloud } from '@ng-icons/lucide';
import { LocaleIconComponent } from '@shared/components/locale-icon';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmSelectImports } from '@spartan-ng/helm/select';

import { ImportDialogContext, ImportDialogResult } from './import-dialog.model';

@Component({
  selector: 'll-translation-import-dialog',
  templateUrl: './import-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [
    HlmDialogImports,
    ReactiveFormsModule,
    HlmButtonImports,
    HlmFieldImports,
    HlmIconImports,
    HlmSelectImports,
    LocaleIconComponent,
  ],
  providers: [provideIcons({ lucideUpload, lucideUploadCloud })],
})
export class ImportDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly dialogRef = inject<BrnDialogRef<ImportDialogResult>>(BrnDialogRef);

  /** Required: the locale picker is built from it. */
  readonly context = injectBrnDialogContext<ImportDialogContext>();

  fileWrong = false;
  fileName = '';

  form = this.fb.group(
    {
      locale: this.fb.control<string | null>(null, [Validators.required]),
      file: this.fb.control<File | null>(null, [Validators.required]),
    },
    { validators: () => (this.fileWrong ? { file: true } : null) },
  );

  protected readonly localeItemToString = (value: string): string => {
    return this.context.locales.find(l => l.id === value)?.name ?? value;
  };

  onFileChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !target.files?.length) return;
    const file = target.files[0];
    const name = file.name.toLowerCase();
    this.fileName = file.name;
    this.fileWrong = !name.endsWith('.json');
    // `de.json` → German, when it is a locale of the space; otherwise the one chosen stays.
    const fromName = this.context.locales.find(it => `${it.id.toLowerCase()}.json` === name)?.id;
    this.form.patchValue({ file, ...(fromName ? { locale: fromName } : {}) });
  }

  save(): void {
    const { file, locale } = this.form.value;
    if (file && locale) this.dialogRef.close({ file, locale });
  }
}
