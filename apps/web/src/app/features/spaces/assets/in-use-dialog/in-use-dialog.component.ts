import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AssetKind } from '@localess/shared';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { InUseDialogContext, InUseDialogResult } from './in-use-dialog.model';

/** A file in use, or a folder holding one, is not deleted: says where, and offers to replace it there. */
@Component({
  selector: 'll-asset-in-use-dialog',
  templateUrl: './in-use-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports],
})
export class InUseDialogComponent {
  protected readonly context = injectBrnDialogContext<InUseDialogContext>();
  private readonly dialogRef = inject<BrnDialogRef<InUseDialogResult>>(BrnDialogRef);
  protected readonly isFolder = this.context.asset.kind === AssetKind.FOLDER;
  protected readonly name =
    this.context.asset.kind === AssetKind.FILE ? `${this.context.asset.name}${this.context.asset.extension}` : this.context.asset.name;

  protected replace(fileId: string): void {
    this.dialogRef.close(fileId);
  }
}
