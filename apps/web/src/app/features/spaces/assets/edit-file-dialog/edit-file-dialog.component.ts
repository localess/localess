import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { ASSET_ALT_MAX_LENGTH, ITEM_NAME_MAX_LENGTH } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideSave } from '@ng-icons/lucide';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';

import { AssetValidator } from '../asset.validator';
import { EditFileDialogContext, EditFileDialogResult } from './edit-file-dialog.model';

@Component({
  selector: 'll-asset-edit-file-dialog',
  templateUrl: './edit-file-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, ReactiveFormsModule, HlmButtonImports, HlmFieldImports, HlmIconImports, HlmInputGroupImports],
  providers: [provideIcons({ lucideSave })],
})
export class EditFileDialogComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  readonly fe = inject(FormErrorHandlerService);
  private readonly dialogRef = inject<BrnDialogRef<EditFileDialogResult>>(BrnDialogRef);

  /** Required, and read in the template: the extension shown in the name addon comes from it. */
  readonly context = injectBrnDialogContext<EditFileDialogContext>();

  isImage = this.context.asset.type.startsWith('image/');

  readonly nameMaxLength = ITEM_NAME_MAX_LENGTH;
  readonly altMaxLength = ASSET_ALT_MAX_LENGTH;

  form: FormGroup = this.fb.group({
    // A name the folder already has is allowed (docs/roadmap/asset-names.md): the folder's list is paged.
    name: this.fb.control('', AssetValidator.NAME),
    alt: this.fb.control('', Validators.maxLength(ASSET_ALT_MAX_LENGTH)),
  });

  ngOnInit(): void {
    this.form.patchValue(this.context.asset);
    // A stored value today's limits refuse says so at once: Save is disabled until it is changed.
    if (this.form.invalid) this.form.markAllAsTouched();
  }

  save(): void {
    this.dialogRef.close(this.form.value as EditFileDialogResult);
  }
}
