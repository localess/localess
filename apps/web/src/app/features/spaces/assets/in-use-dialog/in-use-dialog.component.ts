import { ChangeDetectionStrategy, Component } from '@angular/core';
import { AssetKind } from '@localess/shared';
import { injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { InUseDialogContext } from './in-use-dialog.model';

/** A file in use, or a folder holding one, is not deleted: says where. */
@Component({
  selector: 'll-asset-in-use-dialog',
  templateUrl: './in-use-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports],
})
export class InUseDialogComponent {
  protected readonly context = injectBrnDialogContext<InUseDialogContext>();
  protected readonly isFolder = this.context.asset.kind === AssetKind.FOLDER;
  protected readonly name =
    this.context.asset.kind === AssetKind.FILE ? `${this.context.asset.name}${this.context.asset.extension}` : this.context.asset.name;
}
