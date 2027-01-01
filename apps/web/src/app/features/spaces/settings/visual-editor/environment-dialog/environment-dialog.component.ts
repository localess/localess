import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { PREVIEW_URL_PLACEHOLDERS, previewUrlHasLocale, resolvePreviewUrl } from '@core/utils/preview-url';
import { SHORT_NAME_MAX_LENGTH } from '@localess/shared';
import { SAMPLE_PREVIEW_CONTEXT, SpaceValidator } from '@shared/validators/space.validator';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';

import { EnvironmentDialogContext, EnvironmentDialogResult } from './environment-dialog.model';

/** Adding or editing one Visual Editor environment. */
@Component({
  selector: 'll-environment-dialog',
  templateUrl: './environment-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, ReactiveFormsModule, HlmButtonImports, HlmFieldImports, HlmInputImports, HlmInputGroupImports],
})
export class EnvironmentDialogComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  readonly fe = inject(FormErrorHandlerService);
  protected readonly nameMaxLength = SHORT_NAME_MAX_LENGTH;
  protected readonly placeholders = PREVIEW_URL_PLACEHOLDERS;
  private readonly dialogRef = inject<BrnDialogRef<EnvironmentDialogResult>>(BrnDialogRef);

  /** Optional: no context means a new environment. */
  private readonly context = injectBrnDialogContext<EnvironmentDialogContext>({ optional: true });
  readonly isEdit = this.context?.url != null;

  form: FormGroup = this.fb.group({
    name: this.fb.control('', SpaceValidator.ENVIRONMENT_NAME),
    url: this.fb.control('', SpaceValidator.ENVIRONMENT_URL),
  });

  ngOnInit(): void {
    if (this.isEdit) {
      this.form.patchValue({ name: this.context?.name, url: this.context?.url });
      // A stored value today's limits refuse says so at once: Save is disabled until it is changed.
      if (this.form.invalid) this.form.markAllAsTouched();
    }
  }

  /** Puts a placeholder where the cursor is, in place of what is selected. */
  insert(input: HTMLInputElement, placeholder: string): void {
    input.setRangeText(placeholder, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, 'end');
    this.form.controls['url'].setValue(input.value);
    this.form.controls['url'].markAsDirty();
    input.focus();
  }

  /** What a valid environment URL opens for the sample document. */
  exampleUrl(url: string): string {
    return resolvePreviewUrl(url, SAMPLE_PREVIEW_CONTEXT);
  }

  /** Whether the example depends on the locale (`previewUrlHasLocale`). */
  hasLocale(url: string): boolean {
    return previewUrlHasLocale(url);
  }

  save(): void {
    this.dialogRef.close(this.form.value as EnvironmentDialogResult);
  }
}
