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
  protected readonly lost = this.context.items.filter(it => it.effect === 'goes');
  protected readonly returning = this.context.items.filter(it => it.effect === 'returns');
  protected readonly staying = this.context.items.filter(it => it.effect === 'stays');
  /** Whether undoing the change brings back what goes: all of it, or the translations only until a document is saved. */
  protected readonly keepsContent = this.lost.some(it => !it.untilSaved);
  protected readonly dropsTranslations = this.lost.some(it => it.untilSaved);
  /** The server could not say which documents. */
  protected readonly uncounted = this.context.items.some(it => !it.documents);

  /** Types what the list template gets. */
  protected readonly asItems = (items: LossDialogItem[]) => items;

  close(result: LossDialogResult): void {
    this.dialogRef.close(result);
  }
}
