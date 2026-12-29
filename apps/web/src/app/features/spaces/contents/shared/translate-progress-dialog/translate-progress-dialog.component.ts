import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmProgressImports } from '@spartan-ng/helm/progress';

import { TranslateProgressDialogContext } from './translate-progress-dialog.model';

/**
 * The document's fields being translated, with Cancel. A dialog, so the form it will fill can't be edited, saved or left
 * for another block meanwhile. The caller opens and closes it.
 */
@Component({
  selector: 'll-translate-progress-dialog',
  templateUrl: './translate-progress-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [DecimalPipe, HlmButtonImports, HlmDialogImports, HlmProgressImports],
})
export class TranslateProgressDialogComponent {
  protected readonly context = injectBrnDialogContext<TranslateProgressDialogContext>();
  /** Undefined during the first step: a moving bar instead of an empty one. */
  protected readonly percent = computed(() => {
    const done = this.context.done();
    return done ? Math.round((done / this.context.total) * 100) : undefined;
  });
}
