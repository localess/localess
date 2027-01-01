import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormArray, FormBuilder, FormGroup } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { ContentDocumentWithPath } from '@core/utils/content-summaries';
import { ContentDocument, ContentKind, entryLimits, SchemaFieldKind, SchemaFieldReferences, Space } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideFileSymlink, lucideTrash } from '@ng-icons/lucide';
import { DeprecatedBadgeComponent, DeprecationMessageComponent } from '@shared/components/deprecated';
import { DIALOG_WIDTH_XL } from '@shared/components/dialog/dialog-width';
import { HlmAccordionImports } from '@spartan-ng/helm/accordion';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmItemImports } from '@spartan-ng/helm/item';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { take } from 'rxjs';

import { ContentValidator } from '../content.validator';
import { DocumentStatusComponent } from '../document-status/document-status.component';
import { EntryCountComponent, fullReason, roomFor } from '../entry-count/entry-count.component';
import { ReferencesSelectDialogComponent, ReferencesSelectDialogContext } from '../references-select-dialog';

@Component({
  selector: 'll-references-select',
  templateUrl: './references-select.component.html',
  styleUrls: ['./references-select.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DragDropModule,
    CommonModule,
    HlmButtonImports,
    HlmFieldImports,
    HlmIconImports,
    HlmTooltipImports,
    HlmItemImports,
    DocumentStatusComponent,
    HlmSeparatorImports,
    HlmAccordionImports,
    DeprecatedBadgeComponent,
    DeprecationMessageComponent,
    EntryCountComponent,
  ],
  providers: [
    provideIcons({
      lucideFileSymlink,
      lucideTrash,
      lucideChevronDown,
    }),
  ],
})
export class ReferencesSelectComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  readonly fe = inject(FormErrorHandlerService);
  private readonly dialog = inject(HlmDialogService);
  private readonly spaceStore = inject(SpaceStore);

  // Input
  /** Marks the label required (the editor's default locale only). */
  required = input(false);
  form = input.required<FormArray>();
  component = input.required<SchemaFieldReferences>();
  space = input.required<Space>();
  /** Shared, non-translatable value viewed outside the default locale: shown, but not editable. */
  locked = input(false);
  // Outputs
  referencesChange = output<string[]>();

  /** The ids picked, in their order (the form's values). */
  readonly ids = signal<string[]>([]);
  /** The documents picked, from `SpaceStore` (live: a rename or a publish shows at once); one gone is left out. */
  readonly contents = computed(() =>
    this.ids()
      .map(id => this.spaceStore.contentById().get(id))
      .filter((it): it is ContentDocumentWithPath => it?.kind === ContentKind.DOCUMENT),
  );
  /** The ids picked whose document was deleted (or that are not a document's), once the documents arrived: shown, to remove. */
  readonly missingIds = computed(() =>
    this.spaceStore.contentsLoaded() ? this.ids().filter(id => this.spaceStore.contentById().get(id)?.kind !== ContentKind.DOCUMENT) : [],
  );
  /** How many entries count for the field's limits, as on Save: not those whose target was deleted. */
  protected readonly count = computed(() => this.ids().length - this.missingIds().length);
  protected readonly limits = computed(() => entryLimits(this.component()));
  /** Why nothing can be added: the field holds the most it takes. */
  protected readonly full = computed(() => (this.locked() ? undefined : fullReason(this.count(), this.limits())));
  protected readonly limitErrors = computed(() => (this.locked() ? null : ContentValidator.entryErrors(this.count(), this.limits())));
  // Settings
  settingsStore = inject(LocalSettingsStore);

  ngOnInit(): void {
    this.ids.set(
      this.form()
        .controls.map(it => it.value.uri as string)
        .filter(Boolean),
    );
  }

  openReferenceSelectDialog(): void {
    this.dialog
      .open<ContentDocument[], ReferencesSelectDialogContext>(ReferencesSelectDialogComponent, {
        context: {
          spaceId: this.space().id,
          multiple: true,
          path: this.component().path,
          picked: this.ids(),
          room: roomFor(this.count(), this.limits()),
        },
        contentClass: DIALOG_WIDTH_XL,
      })
      .closed$.pipe(take(1))
      .subscribe({
        next: selectedDocuments => {
          if (selectedDocuments) {
            // Each document once: one already in the list is not added again, and a duplicate stored earlier goes.
            this.ids.update(current => [...new Set([...current, ...selectedDocuments.map(it => it.id)])]);
            this.form().clear();
            this.ids().forEach(id => this.form().push(this.documentToForm(id)));
            this.referencesChange.emit(this.ids());
          }
        },
      });
  }

  documentToForm(id: string): FormGroup {
    return this.fb.group({
      uri: this.fb.control(id),
      kind: this.fb.control(SchemaFieldKind.REFERENCE),
    });
  }

  /** By id: a document gone from the space is not shown, so the list's index is not the form's. */
  deleteReference(id: string) {
    const index = this.ids().indexOf(id);
    if (index < 0) return;
    this.ids.update(current => current.filter((_, i) => i !== index));
    this.form().removeAt(index);
    this.referencesChange.emit(this.ids());
  }

  /** The list's positions turned into the form's (see `deleteReference`). */
  referenceDropDrop(event: CdkDragDrop<string[]>) {
    if (event.previousIndex === event.currentIndex) return;
    const shown = this.contents();
    const from = this.ids().indexOf(shown[event.previousIndex]?.id ?? '');
    const to = this.ids().indexOf(shown[event.currentIndex]?.id ?? '');
    if (from < 0 || to < 0) return;
    const control = this.form().at(from);
    this.form().removeAt(from);
    this.form().insert(to, control);
    this.ids.update(current => {
      const arr = [...current];
      moveItemInArray(arr, from, to);
      return arr;
    });
    this.referencesChange.emit(this.ids());
  }
}
