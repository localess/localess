import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { SchemaType } from '@localess/shared';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { SchemaUsageComponent } from '../shared/schema-usage.component';
import { InUseDialogContext, InUseDialogResult } from './in-use-dialog.model';

/** What stops working without the schema, and what deprecating it means, by its type. */
const TEXTS: Record<SchemaType, { why: string; instead: string }> = {
  [SchemaType.ROOT]: {
    why: 'It is in use, and its documents could no longer be edited without it.',
    instead: 'nobody can add new documents, and these can still be edited. Delete it when none is left.',
  },
  [SchemaType.NODE]: {
    why: 'It is in use, and its blocks could no longer be edited without it.',
    instead: 'nobody can add new blocks, and these can still be edited. Delete it when nothing uses it any more.',
  },
  [SchemaType.ENUM]: {
    why: 'It is in use, and its fields would have no options without it.',
    instead: 'no other field can take its options from it, and these keep working. Delete it when nothing uses it any more.',
  },
};

/** A schema in use is not deleted: says where, and offers the way out of it. */
@Component({
  selector: 'll-schema-in-use-dialog',
  templateUrl: './in-use-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports, SchemaUsageComponent],
})
export class InUseDialogComponent {
  private readonly dialogRef = inject<BrnDialogRef<InUseDialogResult>>(BrnDialogRef);
  protected readonly context = injectBrnDialogContext<InUseDialogContext>();
  protected readonly text = TEXTS[this.context.schema.type];

  deprecate(): void {
    this.dialogRef.close(true);
  }
}
