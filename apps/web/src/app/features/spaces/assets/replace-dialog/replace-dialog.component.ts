import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AssetFile } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideArrowRight,
  lucideFile,
  lucideFileDigit,
  lucideFileImage,
  lucideFileMusic,
  lucideFileText,
  lucideFileVideoCamera,
} from '@ng-icons/lucide';
import { fileIcon, filePreview } from '@shared/models/asset.model';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';

import { ReplaceDialogContext, ReplaceDialogResult } from './replace-dialog.model';

/** The last step of Replace: both files, the documents that change, and what visitors see at once. */
@Component({
  selector: 'll-asset-replace-dialog',
  templateUrl: './replace-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports, HlmBadgeImports, HlmCheckboxImports, HlmFieldImports, HlmIconImports],
  providers: [
    provideIcons({
      lucideArrowRight,
      lucideFile,
      lucideFileDigit,
      lucideFileImage,
      lucideFileMusic,
      lucideFileText,
      lucideFileVideoCamera,
    }),
  ],
})
export class ReplaceDialogComponent {
  protected readonly context = injectBrnDialogContext<ReplaceDialogContext>();
  private readonly dialogRef = inject<BrnDialogRef<ReplaceDialogResult>>(BrnDialogRef);

  protected readonly documents = this.context.usage.documents;
  protected readonly name = `${this.context.file.name}${this.context.file.extension}`;
  protected readonly count = this.documents.count === 1 ? '1 document' : `${this.documents.count} documents`;
  protected readonly files = [this.context.file, this.context.replacement].map(file => ({
    id: file.id,
    name: `${file.name}${file.extension}`,
    details: [this.context.locationOf(file.parentId), dimensions(file)].filter(it => it).join(' · '),
    icon: fileIcon(file.type),
    thumbnail:
      filePreview(file.type) && !file.missingFile ? `/api/app/spaces/${this.context.spaceId}/assets/${file.id}/thumbnail` : undefined,
  }));
  protected readonly remove = signal(this.context.remove);

  /** What is online changes without a publish, unlike any other edit: said before it happens. */
  protected readonly online = onlineText(this.documents.count, this.documents.published);

  protected replace(): void {
    this.dialogRef.close({ remove: this.remove() });
  }
}

function dimensions({ metadata }: AssetFile): string | undefined {
  return metadata?.width && metadata.height ? `${metadata.width} × ${metadata.height}` : undefined;
}

function onlineText(count: number, published: number): string {
  if (!published) return count === 1 ? 'It is not online.' : 'None of them is online.';
  const which =
    count === 1 ? 'It is' : published === count ? 'All of them are' : published === 1 ? 'One of them is' : `${published} of them are`;
  return `${which} online: visitors see the new file at once, without a publish. Other changes that are not published yet stay unpublished.`;
}
