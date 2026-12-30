import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { LossDialogContext, LossDialogItem, LossDialogResult } from './loss-dialog.model';

@Component({
  selector: 'll-schema-loss-dialog',
  templateUrl: './loss-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [NgTemplateOutlet, HlmDialogImports, HlmButtonImports],
})
export class LossDialogComponent {
  private readonly dialogRef = inject<BrnDialogRef<LossDialogResult>>(BrnDialogRef);
  protected readonly context = injectBrnDialogContext<LossDialogContext>();
  /** What goes, and what only no longer fits. */
  protected readonly lost = this.context.items.filter(it => !it.stays);
  protected readonly staying = this.context.items.filter(it => it.stays);
  /** The server could not say which documents. */
  protected readonly uncounted = this.context.items.some(it => !it.documents);

  /** Types what the list template gets. */
  protected readonly asItems = (items: LossDialogItem[]) => items;

  save(): void {
    this.dialogRef.close(true);
  }
}
