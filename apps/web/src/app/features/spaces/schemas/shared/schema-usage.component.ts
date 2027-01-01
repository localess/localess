import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SchemaUsage, SchemaUsageDocuments } from '@localess/shared';

/** Where a schema is in use: its documents, the documents holding its blocks, and the fields of other schemas that name it. */
@Component({
  selector: 'll-schema-usage',
  template: `
    <ul class="flex flex-col gap-2 text-sm">
      @if (usage().contents.count) {
        <li class="rounded-md border px-3 py-2">
          <ng-container [ngTemplateOutlet]="documents" [ngTemplateOutletContext]="{ $implicit: 'Documents', of: usage().contents }" />
        </li>
      }
      @if (usage().blocks.count) {
        <li class="rounded-md border px-3 py-2">
          <ng-container
            [ngTemplateOutlet]="documents"
            [ngTemplateOutletContext]="{ $implicit: 'Documents with its blocks', of: usage().blocks }" />
        </li>
      }
      @if (usage().fields.length) {
        <li class="rounded-md border px-3 py-2">
          <div class="flex justify-between gap-3 font-medium">
            Fields <span class="text-muted-foreground font-normal">{{ usage().fields.length }}</span>
          </div>
          <ul class="mt-1 list-disc pl-5">
            @for (it of usage().fields; track $index) {
              <li class="break-words">{{ it.schema }} › {{ it.field }}</li>
            }
          </ul>
        </li>
      }
    </ul>

    <ng-template #documents let-title let-of="of">
      @let found = asDocuments(of);
      <div class="flex justify-between gap-3 font-medium">
        {{ title }} <span class="text-muted-foreground font-normal">{{ found.count }}</span>
      </div>
      <ul class="mt-1 list-disc pl-5">
        @for (document of found.first; track document.fullSlug) {
          <li class="break-words"
            >{{ document.name }} <span class="text-muted-foreground">({{ document.fullSlug }})</span></li
          >
        }
        @if (found.count > found.first.length) {
          <li class="text-muted-foreground">and {{ found.count - found.first.length }} more</li>
        }
      </ul>
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  host: { class: 'block max-h-[40vh] overflow-y-auto' },
})
export class SchemaUsageComponent {
  readonly usage = input.required<SchemaUsage>();

  /** Types what the documents template gets. */
  protected readonly asDocuments = (documents: SchemaUsageDocuments) => documents;
}
