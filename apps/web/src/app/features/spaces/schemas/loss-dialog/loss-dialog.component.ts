import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { LossDialogContext, LossDialogResult } from './loss-dialog.model';

@Component({
  selector: 'll-schema-loss-dialog',
  templateUrl: './loss-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports],
})
export class LossDialogComponent {
  private readonly dialogRef = inject<BrnDialogRef<LossDialogResult>>(BrnDialogRef);
  protected readonly context = injectBrnDialogContext<LossDialogContext>();
  protected readonly items = this.context.items;
  /** The server could not say which documents. */
  protected readonly uncounted = this.items.some(it => !it.documents);

  save(): void {
    this.dialogRef.close(true);
  }
}
