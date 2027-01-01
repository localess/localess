import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormControl, FormGroup, FormRecord, ReactiveFormsModule, ValidationErrors } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { NotificationService } from '@core/services/notification.service';
import { TranslateService } from '@core/services/translate.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { ContentSummaryWithPath } from '@core/utils/content-summaries';
import { translateErrorMessage } from '@core/utils/translate-error';
import {
  CONTENT_DEFAULT_LOCALE,
  ContentAsset,
  ContentData,
  ContentLink,
  ContentReference,
  ContentValue,
  EntryLimits,
  entryLimits,
  isEmptyPointer,
  isEmptyRichText,
  isFieldRequired,
  isFieldTranslatable,
  listedOptionValue,
  Locale,
  Schema,
  SchemaComponent,
  SchemaEnum,
  SchemaEnumValue,
  SchemaField,
  SchemaFieldKind,
  SchemaFieldOption,
  SchemaFieldOptions,
  SchemaFieldSchema,
  SchemaFieldSchemas,
  SchemaType,
  Space,
} from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideBookCopy,
  lucideCirclePlus,
  lucideGripVertical,
  lucideInfo,
  lucideLanguages,
  lucideRotateCcw,
  lucideTrash,
  lucideX,
} from '@ng-icons/lucide';
import { tablerRowInsertBottom, tablerRowInsertTop } from '@ng-icons/tabler-icons';
import {
  Choice,
  DeprecatedBadgeComponent,
  DeprecatedChoiceComponent,
  DeprecationMessageComponent,
  DeprecationNoticeComponent,
  toChoices,
} from '@shared/components/deprecated';
import { toProviderLocale } from '@shared/models/locale.model';
import { deprecationText } from '@shared/models/schema.model';
import { HlmAccordionImports } from '@spartan-ng/helm/accordion';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmItemImports } from '@spartan-ng/helm/item';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { Subscription } from 'rxjs';
import { auditTime, filter, tap } from 'rxjs/operators';
import { v4 } from 'uuid';

import { AssetSelectComponent } from '../shared/asset-select/asset-select.component';
import { AssetsSelectComponent } from '../shared/assets-select/assets-select.component';
import { duplicateBlock, removeBlock } from '../shared/block-actions';
import { extractSchemaContent, hasStoredValue } from '../shared/content.utils';
import { ContentValidator } from '../shared/content.validator';
import { ContentHelperService } from '../shared/content-helper.service';
import { EntryCountComponent, fullReason } from '../shared/entry-count/entry-count.component';
import { LinkSelectComponent } from '../shared/link-select/link-select.component';
import { MarkdownEditorComponent } from '../shared/markdown-editor/markdown-editor.component';
import { ReferenceSelectComponent } from '../shared/reference-select/reference-select.component';
import { ReferencesSelectComponent } from '../shared/references-select/references-select.component';
import { RichTextEditorComponent } from '../shared/rich-text-editor/rich-text-editor.component';
import { liveCount, staleBlockReason } from '../shared/stale-content';
import { TranslateMenuComponent } from '../shared/translate-menu/translate-menu.component';
import { AddSchemaMenuComponent } from './add-schema-menu.component';
import { SchemaFieldFocus, SchemaSelectChange } from './edit-document-schema.model';

// Preview updates are sent at most this often while typing.
const FORM_CHANGE_INTERVAL = 200;
/** Where a field is edited, in order of preference (a rich text's toolbar and an asset field's list are buttons too). */
const FIELD_CONTROLS = [
  '[contenteditable="true"], textarea:not(:disabled)',
  'input:not(:disabled):not([readonly])',
  'button:not(:disabled)',
];
const CLEARED_AS_NO_VALUE: readonly SchemaFieldKind[] = [SchemaFieldKind.COLOR, SchemaFieldKind.DATE, SchemaFieldKind.DATETIME];

const isObject = (value: ContentValue | undefined): value is Exclude<ContentValue, string | number | boolean | unknown[]> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A block of a SCHEMA(S) field: an object with its schema. */
const isBlock = (value: unknown): value is ContentData =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && '_schema' in value && '_id' in value;

@Component({
  selector: 'll-content-document-schema-edit',
  templateUrl: './edit-document-schema.component.html',
  styleUrls: ['./edit-document-schema.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    CommonModule,
    RichTextEditorComponent,
    TranslateMenuComponent,
    LinkSelectComponent,
    ReferenceSelectComponent,
    ReferencesSelectComponent,
    AssetSelectComponent,
    AssetsSelectComponent,
    DragDropModule,
    HlmFieldImports,
    DeprecatedBadgeComponent,
    DeprecatedChoiceComponent,
    DeprecationMessageComponent,
    DeprecationNoticeComponent,
    AddSchemaMenuComponent,
    EntryCountComponent,
    HlmButtonImports,
    HlmTooltipImports,
    HlmIconImports,
    HlmItemImports,
    HlmInputGroupImports,
    HlmSwitchImports,
    HlmSelectImports,
    MarkdownEditorComponent,
    HlmAccordionImports,
    HlmSeparatorImports,
  ],
  providers: [
    provideIcons({
      lucideCirclePlus,
      lucideTrash,
      lucideGripVertical,
      tablerRowInsertTop,
      tablerRowInsertBottom,
      lucideBookCopy,
      lucideLanguages,
      lucideInfo,
      lucideX,
      lucideRotateCcw,
    }),
  ],
})
export class EditDocumentSchemaComponent {
  private readonly fb = inject(FormBuilder);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly contentHelperService = inject(ContentHelperService);
  private readonly translateService = inject(TranslateService);
  private readonly notificationService = inject(NotificationService);
  readonly fe = inject(FormErrorHandlerService);

  // Form
  form: FormRecord = this.fb.record({});
  private formChanges?: Subscription;
  private pendingFormChange?: Record<string, unknown>;
  /** The last `clickSchemaField` that was answered. */
  private answeredFocus?: SchemaFieldFocus;

  schemaForm = viewChild<ElementRef<HTMLFormElement>>('schemaForm');

  isDefaultLocale = computed(() => this.selectedLocale().id === CONTENT_DEFAULT_LOCALE.id);

  /** Removes a field's value, as an emptied input does: the field then holds no value (another locale falls back). */
  clearValue(fieldName: string): void {
    const control = this.form.controls[fieldName];
    control.setValue(null);
    control.markAsDirty();
  }

  /**
   * In another locale, the default locale's value a translatable COLOR, DATE or DATETIME field falls back to while it
   * has none of its own: their inputs ignore `placeholder`, so the template shows it next to the input.
   */
  defaultLocaleValue(field: SchemaField): string | undefined {
    if (this.isDefaultLocale() || !isFieldTranslatable(field)) return undefined;
    const value = this.data()[field.name];
    return typeof value === 'string' && value ? value : undefined;
  }

  protected showHiddenFields(): void {
    this.shownFor.set(this.documentId());
  }

  /** Whether a deprecated switch holds a value to remove: off is one too, and nothing else empties a switch. */
  protected canRemoveSwitch(field: SchemaField): boolean {
    return field.kind === SchemaFieldKind.BOOLEAN && this.isDefaultLocale() && !this.readOnly() && field.name in this.data();
  }

  /** In another locale, what a translatable BOOLEAN field falls back to while it has no value of its own. */
  booleanDefaultHint(field: SchemaField): string | undefined {
    if (this.isDefaultLocale() || !isFieldTranslatable(field)) return undefined;
    return this.data()[field.name] === true ? 'Default: on' : 'Default: off';
  }

  /** Whether the form marks the field required: checked in the default locale only (`isFieldRequired`). */
  isRequiredHere(field: SchemaField): boolean {
    return this.isDefaultLocale() && isFieldRequired(field, this.schemaMapByName());
  }

  /**
   * Whether the field's value can only be read: the whole form is read-only, or the field isn't translatable and is
   * viewed outside the default locale (its value is shared by every locale).
   */
  isLocked(field: SchemaField): boolean {
    return this.readOnly() || (!this.isDefaultLocale() && !isFieldTranslatable(field));
  }
  selectedLocaleId = computed(() => this.selectedLocale().id);
  // Subscriptions
  settingsStore = inject(LocalSettingsStore);

  private destroyRef = inject(DestroyRef);

  // Inputs
  readonly documents = input<ContentSummaryWithPath[]>([]);
  readonly space = input<Space>();
  readonly data = input<ContentData>({ _id: '', _schema: '' });
  schemas = input.required<Schema[]>();
  /**
   * Incremented by the parent to force a regeneration after it mutates the document in place.
   *
   * The regeneration effect below keys off the document id and the selected locale, neither of
   * which changes when a bulk translation writes new values into the same document.
   */
  readonly refresh = input(0);
  /** Shows the document without letting it be changed: every field disabled, no block added, moved or removed. */
  readonly readOnly = input(false);
  selectedLocale = input.required<Locale>();
  availableLocales = input.required<Locale[]>();
  // Form Highlight
  hoverSchemaPath = input<string[]>();
  hoverSchemaField = input<string>();
  // Handle on Click Focus Event
  clickSchemaField = input<SchemaFieldFocus>();
  // Outputs
  schemaChange = output<SchemaSelectChange>();
  formChange = output<string>();
  structureChange = output<string>();
  // Form -> iFrame hover highlight
  schemaHover = output<{ id: string; schema: string; field?: string }>();
  schemaLeave = output<void>();

  rootSchema = computed(() =>
    this.schemas()
      .filter(it => it.type === SchemaType.ROOT || it.type === SchemaType.NODE)
      .map(it => it as SchemaComponent)
      .find(it => it.name === this.data()?._schema),
  );
  documentId = computed(() => this.data()._id);
  /** The deprecated fields without a value when the form was built: one emptied since stays until the next form. */
  private readonly unusedFields = signal<ReadonlySet<string>>(new Set());
  /** The document or block whose unused deprecated fields were asked for (`showHiddenFields`). */
  private readonly shownFor = signal<string | undefined>(undefined);
  protected readonly hiddenFields = computed(() => (this.shownFor() === this.documentId() ? new Set<string>() : this.unusedFields()));
  protected readonly visibleFields = computed(() => (this.rootSchema()?.fields ?? []).filter(it => !this.hiddenFields().has(it.name)));
  schemaMapByName = computed(() => new Map<string, Schema>(this.schemas().map(it => [it.name, it])));
  schemaCompNodeList = computed(() =>
    this.schemas()
      .filter(it => it.type === SchemaType.NODE)
      .map(it => it as SchemaComponent),
  );
  schemaCompNodeByName = computed(
    () =>
      new Map<string, SchemaComponent>(
        this.schemas()
          .filter(it => it.type === SchemaType.NODE)
          .map(it => it as SchemaComponent)
          .map(it => [it.name, it]),
      ),
  );
  schemaEnumMapByName = computed(
    () =>
      new Map<string, SchemaEnum>(
        this.schemas()
          .filter(it => it.type === SchemaType.ENUM)
          .map(it => it as SchemaEnum)
          .map(it => [it.name, it]),
      ),
  );
  optionItemToStringMap = computed(() => {
    const map = new Map<string, (v: string | string[]) => string>();
    for (const [id, schema] of this.schemaEnumMapByName()) {
      const values = schema.values ?? [];
      const toLabel = (v: string) => values.find(o => o.value === v)?.name ?? v;
      const rank = (v: string) => {
        const index = values.findIndex(o => o.value === v);
        return index === -1 ? values.length : index;
      };
      map.set(id, (value: string | string[]) =>
        Array.isArray(value)
          ? [...value]
              .sort((a, b) => rank(a) - rank(b))
              .map(toLabel)
              .join(', ')
          : toLabel(value),
      );
    }
    return map;
  });
  //Loadings
  isFormLoading = signal(true);

  constructor() {
    effect(() => {
      const element = this.schemaForm()?.nativeElement;
      const field = this.hoverSchemaField();
      if (element && field) {
        element
          .querySelector<HTMLElement>(`.mat-mdc-text-field-wrapper:has(#schema-field-${field})`)
          ?.classList.add('mdc-text-field--focused');
        element.querySelector<HTMLElement>(`[hlminputgroup]:has(#schema-field-${field})`)?.classList.add('border-primary');
      } else if (element) {
        element.querySelectorAll<HTMLElement>(`[id^="schema-field-"]`).forEach(item => {
          if (item !== document.activeElement) {
            item.closest('.mat-mdc-text-field-wrapper')?.classList.remove('mdc-text-field--focused');
            item.closest('[hlminputgroup]')?.classList.remove('border-primary');
          }
        });
      }
    });
    // Regenerates the form once on creation, and again whenever the document (_id) or the
    // selected locale actually changes. rootSchema/schemas are read untracked so a schemas()
    // reference change alone (e.g. a reload) doesn't trigger a regeneration on its own.
    effect(() => {
      this.documentId();
      this.selectedLocaleId();
      this.refresh();
      this.readOnly();
      untracked(() => this.onChanged());
    });
    // After the effect above: when the block or the locale changed with the request, the old form is gone by now and
    // this runs again once the new one is rendered. Each request is answered once, so a later form keeps its focus.
    effect(() => {
      const element = this.schemaForm()?.nativeElement;
      const request = this.clickSchemaField();
      if (!element || !request || request === this.answeredFocus || request.id !== this.documentId()) return;
      this.answeredFocus = request;
      untracked(() => {
        if (!this.hiddenFields().has(request.field)) return;
        this.showHiddenFields();
        this.cd.detectChanges();
      });
      this.focusField(element, request.field);
    });
  }

  /** Brings a field into view and focuses where it is edited: its text, else its first input, else its first button. */
  private focusField(form: HTMLElement, name: string): void {
    const field = form.querySelector<HTMLElement>(`[data-schema-field="${CSS.escape(name)}"]`);
    if (!field) return;
    field.scrollIntoView({ block: 'nearest' });
    const control = FIELD_CONTROLS.map(it => field.querySelector<HTMLElement>(it)).find(it => it !== null);
    // The ring shows after a mouse click too: on a button it is the only sign of where the focus went.
    control?.focus({ focusVisible: true });
  }

  generateForm(): void {
    this.stopFormChanges();
    const rootSchema = this.rootSchema();
    if (rootSchema && (rootSchema.type === SchemaType.ROOT || rootSchema.type === SchemaType.NODE)) {
      // true - check all fields, false - all fields become optional
      this.form = this.contentHelperService.generateSchemaForm(rootSchema, this.schemaMapByName(), this.isDefaultLocale());
    }
  }

  onChanged(): void {
    this.isFormLoading.set(true);
    this.cd.detectChanges();
    this.generateForm();
    this.formPatch();
    this.chosenAtFirst.clear();
    for (const it of this.rootSchema()?.fields ?? []) {
      if (it.kind === SchemaFieldKind.OPTION || it.kind === SchemaFieldKind.OPTIONS) this.chosenAtFirst.set(it.name, this.chosenValues(it));
    }
    const unused = (this.rootSchema()?.fields ?? []).filter(it => it.deprecated && !hasStoredValue(this.data(), it));
    this.unusedFields.set(new Set(unused.map(it => it.name)));
    if (this.readOnly()) {
      // Never subscribed: the pickers fill in their empty groups on their own, and nothing may reach the document.
      this.form.disable({ emitEvent: false });
    } else {
      // Subscribed after the patch, so loading the form isn't reported as an edit.
      this.listenToFormChanges();
    }
    this.isFormLoading.set(false);
  }

  // Form values are written to data() on every change, so save/publish always see the latest
  // edit; only the formChange notification (the preview update) is throttled.
  private listenToFormChanges(): void {
    const rootSchema = this.rootSchema();
    if (!rootSchema || (rootSchema.type !== SchemaType.ROOT && rootSchema.type !== SchemaType.NODE)) return;
    this.formChanges = this.form.valueChanges
      .pipe(
        filter(it => Object.keys(it).length !== 0),
        tap(formValue => {
          this.writeFormValue(rootSchema, formValue);
          this.pendingFormChange = formValue;
        }),
        auditTime(FORM_CHANGE_INTERVAL),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => this.emitPendingFormChange(),
        error: (err: unknown) => console.error(err),
      });
  }

  // Drops the previous form's subscription, first delivering an edit it was still holding back.
  private stopFormChanges(): void {
    this.formChanges?.unsubscribe();
    this.formChanges = undefined;
    this.emitPendingFormChange();
  }

  private emitPendingFormChange(): void {
    if (this.pendingFormChange === undefined) return;
    const formValue = this.pendingFormChange;
    this.pendingFormChange = undefined;
    this.formChange.emit(JSON.stringify(formValue));
  }

  /** `values` sorted as `source` lists them; a value it does not have goes last. Anything but a list is returned as it is. */
  private inEnumOrder(source: string, values: unknown): unknown {
    if (!Array.isArray(values)) return values;
    const order = (this.schemaEnumMapByName().get(source)?.values ?? []).map(it => it.value);
    const rank = (value: unknown) => {
      const index = typeof value === 'string' ? order.indexOf(value) : -1;
      return index === -1 ? order.length : index;
    };
    return [...(values as unknown[])].sort((a, b) => rank(a) - rank(b));
  }

  private writeFormValue(rootSchema: SchemaComponent, formValue: Record<string, unknown>): void {
    for (const field of rootSchema.fields || []) {
      if (field.kind === SchemaFieldKind.SCHEMAS) continue;
      if (field.kind === SchemaFieldKind.SCHEMA) continue;
      // The values an OPTIONS select gives in the order they were picked are stored in their enum's order.
      const value = field.kind === SchemaFieldKind.OPTIONS ? this.inEnumOrder(field.source, formValue[field.name]) : formValue[field.name];
      // An emptied rich text editor leaves a document of empty paragraphs: stored as no value, as `''` is.
      const emptyRichText = field.kind === SchemaFieldKind.RICH_TEXT && isEmptyRichText(value);
      // A cleared date, date-time or color input gives `''`, which is no date or color: stored as no value.
      const emptyPicker = value === '' && CLEARED_AS_NO_VALUE.includes(field.kind);
      // A link, reference or asset picker nobody filled still gives its group's object: stored as no value.
      const emptyPointer = isEmptyPointer(field, value);
      if (this.isDefaultLocale()) {
        // A deprecated switch nobody turned on gets no value: it would never run out of documents.
        if (field.kind === SchemaFieldKind.BOOLEAN && field.deprecated && value === false && !(field.name in this.data())) continue;
        // check everything
        if (value === null || emptyRichText || emptyPicker || emptyPointer) {
          delete this.data()[field.name];
        } else {
          this.data()[field.name] = value;
        }
      } else {
        // check only locale
        if (isFieldTranslatable(field)) {
          if (value === undefined || value === null || value === '' || emptyRichText || emptyPointer) {
            delete this.data()[`${field.name}_i18n_${this.selectedLocaleId()}`];
          } else if (Array.isArray(value) && value.length === 0) {
            delete this.data()[`${field.name}_i18n_${this.selectedLocaleId()}`];
          } else {
            this.data()[`${field.name}_i18n_${this.selectedLocaleId()}`] = value;
          }
        }
        // A non-translatable field holds one value shared by every locale, editable only in the
        // default locale. Its control is not always disabled here (reference and asset pickers keep
        // theirs enabled to show the value), so never write it back from another locale.
      }
    }
  }

  formPatch(): void {
    this.form.reset();
    const rootSchema = this.rootSchema();
    if (rootSchema) {
      const schemaContent = extractSchemaContent(this.data(), rootSchema, this.selectedLocaleId(), false);
      this.form.patchValue(schemaContent);
      Object.getOwnPropertyNames(schemaContent).forEach(fieldName => {
        const content = schemaContent[fieldName];
        if (content instanceof Array) {
          // Assets
          if (content.some(it => it.kind === SchemaFieldKind.ASSET)) {
            const assets: ContentAsset[] = content;
            const fa = this.form.controls[fieldName] as FormArray;
            assets.forEach(it => fa.push(this.contentHelperService.assetContentToForm(it)));
          }
          // References
          if (content.some(it => it.kind === SchemaFieldKind.REFERENCE)) {
            const references: ContentReference[] = content;
            const fa = this.form.controls[fieldName] as FormArray;
            references.forEach(it => fa.push(this.contentHelperService.referenceContentToForm(it)));
          }
        }
      });
    }
  }

  /**
   * Whether a block can be added to the field: not to a deprecated one. When every schema it allows is deprecated the
   * menu still opens, and says so.
   */
  protected canAddBlock(field: SchemaField): boolean {
    return !field.deprecated;
  }

  protected canCopyBlock(field: SchemaField, item: ContentData): boolean {
    return !field.deprecated && !this.schemaMapByName().get(item._schema)?.deprecated;
  }

  /** The limits of a list of blocks, and how many of its blocks count for them, as on Save: not the stale ones. */
  protected limitsOf(field: SchemaFieldSchemas): EntryLimits {
    return entryLimits(field, this.schemaMapByName());
  }

  protected blockCount(field: SchemaFieldSchemas): number {
    return liveCount(field, this.data()[field.name], { schemas: this.schemaMapByName() });
  }

  /** Why no block can be added to the list, or cloned in it: it holds the most it takes. */
  protected fullReasonOf(field: SchemaFieldSchemas): string | undefined {
    return fullReason(this.blockCount(field), this.limitsOf(field));
  }

  protected limitErrorsOf(field: SchemaFieldSchemas): ValidationErrors | null {
    return this.readOnly() ? null : ContentValidator.entryErrors(this.blockCount(field), this.limitsOf(field));
  }

  /** The Add Schema menu of a field: a new block can not be of a deprecated schema, which is shown last. */
  protected schemaChoices(field: SchemaFieldSchema | SchemaFieldSchemas): Choice<SchemaComponent>[] {
    return toChoices(this.filterSchema(field.schemas ?? []));
  }

  /** The node schemas of `ids`, by display name. */
  filterSchema(ids: string[]): SchemaComponent[] {
    return ids
      .map(id => this.schemaCompNodeByName().get(id))
      .filter(it => it !== undefined)
      .sort((a, b) => {
        if (a.displayName) {
          if (b.displayName) {
            return a.displayName.localeCompare(b.displayName);
          }
          return a.displayName.localeCompare(b.id);
        } else {
          if (b.displayName) {
            return a.id.localeCompare(b.displayName);
          }
          return a.id.localeCompare(b.id);
        }
      });
  }

  addSchemaOne(field: SchemaField, schema: Schema): void {
    const sch: ContentData | undefined = this.data()[field.name] as ContentData | undefined;
    if (sch) {
      this.data()[field.name] = {
        _id: v4(),
        _schema: schema.name,
      };
    } else {
      this.data()[field.name] = {
        _id: v4(),
        _schema: schema.name,
      };
    }
    this.structureChange.emit(`addSchemaOne ${field.name} ${schema.name}`);
  }

  removeSchemaOne(field: SchemaField): void {
    removeBlock({ parent: this.data(), field: field.name });
    this.structureChange.emit(`removeSchemaOne ${field.name}`);
  }

  addSchemaMany(field: SchemaField, schema: Schema, index?: number): void {
    const fieldData: ContentData[] | undefined = this.data()[field.name] as ContentData[] | undefined;
    if (fieldData) {
      if (index !== undefined) {
        // add at index
        fieldData.splice(index, 0, {
          _id: v4(),
          _schema: schema.name,
        });
      } else {
        fieldData.push({
          _id: v4(),
          _schema: schema.name,
        });
      }
    } else {
      this.data()[field.name] = [
        {
          _id: v4(),
          _schema: schema.name,
        },
      ];
    }
    this.structureChange.emit(`addSchemaMany ${field.name} ${schema.name}`);
  }

  duplicateSchemaMany(field: SchemaField, item: ContentData, idx: number): void {
    duplicateBlock({ parent: this.data(), field: field.name, index: idx });
    this.structureChange.emit(`duplicateSchemaMany ${item._schema} ${item._id}`);
  }

  removeSchemaMany(field: SchemaField, schemaId: string): void {
    const sch: ContentData[] | undefined = this.data()[field.name] as ContentData[] | undefined;
    const index = sch?.findIndex(it => it._id == schemaId) ?? -1;
    if (index >= 0) {
      removeBlock({ parent: this.data(), field: field.name, index });
    }
    this.structureChange.emit(`removeSchemaMany ${field.name}`);
  }

  navigationTo(contentId: string, fieldName: string, schemaName: string): void {
    this.schemaChange.emit({ contentId, fieldName, schemaName: schemaName });
  }

  onFieldHover(fieldName: string): void {
    this.schemaHover.emit({ id: this.data()._id, schema: this.data()._schema, field: fieldName });
  }

  onItemHover(item: ContentData): void {
    this.schemaHover.emit({ id: item._id, schema: item._schema });
  }

  onSchemaLeave(): void {
    this.schemaLeave.emit();
  }

  onAssetsChange() {
    this.form.updateValueAndValidity();
    this.cd.markForCheck();
  }

  schemaDropDrop(event: CdkDragDrop<string[], any>, data: any[]): void {
    if (event.previousIndex === event.currentIndex) return;
    moveItemInArray(data, event.previousIndex, event.currentIndex);
    this.structureChange.emit(`schemaDropDrop from-${event.previousIndex} to-${event.currentIndex}`);
  }

  // --- Typed access for the template: the form is built per field kind (`generateSchemaForm`) -----------------------

  /** A scalar field's control (MARKDOWN, RICH_TEXT). */
  protected controlOf(name: string): FormControl {
    return this.form.controls[name] as FormControl;
  }

  /** An object field's control group (LINK, REFERENCE, ASSET). */
  protected groupOf(name: string): FormGroup {
    return this.form.controls[name] as FormGroup;
  }

  /** A list field's control array (REFERENCES, ASSETS). */
  protected arrayOf(name: string): FormArray {
    return this.form.controls[name] as FormArray;
  }

  /** A field's value as text (a markdown field's default): only a string is text. */
  protected textValue(name: string): string | undefined {
    const value = this.data()[name];
    return typeof value === 'string' ? value : undefined;
  }

  /** What a select shows before a value is chosen in another locale: the default locale's value, an option list joined. */
  /** In another locale, the names of the default locale's OPTION/OPTIONS value, shown while the locale has none. */
  protected optionPlaceholder(field: SchemaField): string | undefined {
    if (this.isDefaultLocale()) return undefined;
    return this.optionNames(field, this.data()[field.name]);
  }

  /** An OPTION/OPTIONS value as the names its ENUM gives it; a value the ENUM does not have shows as it is. */
  private optionNames(field: SchemaField, value: unknown): string | undefined {
    if (field.kind !== SchemaFieldKind.OPTION && field.kind !== SchemaFieldKind.OPTIONS) return undefined;
    const isList = Array.isArray(value) && value.length > 0 && value.every(it => typeof it === 'string');
    if (!isList && (typeof value !== 'string' || !value)) return undefined;
    const names = this.optionItemToStringMap().get(field.source);
    if (names) return names(value as string | string[]);
    return Array.isArray(value) ? value.join(', ') : (value as string);
  }

  /** The values each OPTION/OPTIONS field had when the form was built. */
  private readonly chosenAtFirst = new Map<string, readonly string[]>();

  /**
   * The values an OPTION/OPTIONS field lists: a deprecated one is last, and can be chosen only where it is already, or was
   * when the form was built, so that a wrong click can be undone.
   */
  protected optionChoices(field: SchemaFieldOption | SchemaFieldOptions): Choice<SchemaEnumValue>[] {
    const kept = [...this.chosenValues(field), ...(this.chosenAtFirst.get(field.name) ?? [])];
    return toChoices(this.schemaEnumMapByName().get(field.source)?.values ?? [], it => kept.includes(it.value));
  }

  /** What to say under an OPTION/OPTIONS field of each deprecated value it holds. */
  protected deprecatedOptions(field: SchemaFieldOption | SchemaFieldOptions): string[] {
    const chosen = this.chosenValues(field);
    return (this.schemaEnumMapByName().get(field.source)?.values ?? [])
      .filter(it => it.deprecated && chosen.includes(it.value))
      .map(it => deprecationText(it.name, it));
  }

  private chosenValues(field: SchemaField): string[] {
    const value: unknown = this.form.controls[field.name]?.value;
    return (Array.isArray(value) ? value : [value]).filter(it => typeof it === 'string');
  }

  /**
   * The OPTION/OPTIONS values in the form that the field's ENUM no longer has: kept on save until removed
   * (`removeUnlistedOptions`), and left out by the API.
   */
  unlistedOptionsMessage(field: SchemaField): string | undefined {
    if (field.kind !== SchemaFieldKind.OPTION && field.kind !== SchemaFieldKind.OPTIONS) return undefined;
    const source = this.schemaEnumMapByName().get(field.source);
    if (!source) return undefined;
    const value: unknown = this.form.controls[field.name]?.value;
    const values: unknown[] = Array.isArray(value) ? value : value === null || value === undefined || value === '' ? [] : [value];
    const listed = new Set((source.values ?? []).map(it => it.value));
    const gone = values.filter(it => typeof it !== 'string' || !listed.has(it));
    if (gone.length === 0) return undefined;
    const quoted = gone.map(it => `'${String(it)}'`).join(', ');
    const enumName = source.displayName || source.name;
    return gone.length === 1
      ? `${quoted} was removed from ${enumName}: the API leaves it out.`
      : `${quoted} were removed from ${enumName}: the API leaves them out.`;
  }

  /** Takes the values its ENUM no longer has out of an OPTION/OPTIONS field (`unlistedOptionsMessage`). */
  removeUnlistedOptions(field: SchemaField): void {
    const control = this.form.controls[field.name];
    if (!control) return;
    const kept = listedOptionValue(field, control.value, this.schemaMapByName());
    control.setValue(kept ?? null);
    control.markAsDirty();
  }

  /** Whether a block's schema still exists, but `field` no longer allows it: kept on save until removed, left out by the API. */
  isUnlistedBlock(field: SchemaField, item: ContentData): boolean {
    return staleBlockReason(field, item, this.schemaMapByName()) === 'schema-unlisted';
  }

  /** A LINK field's value. */
  protected linkValue(name: string): ContentLink | undefined {
    const value = this.data()[name];
    return isObject(value) && 'kind' in value && value.kind === 'link' ? (value as ContentLink) : undefined;
  }

  /** A SCHEMA field's block. */
  protected blockValue(name: string): ContentData | undefined {
    const value = this.data()[name];
    return isBlock(value) ? value : undefined;
  }

  /**
   * A SCHEMAS field's blocks, in their order: the stored array itself, never a copy (a drop reorders it in place,
   * `schemaDropDrop`).
   */
  protected blocksValue(name: string): ContentData[] {
    const value = this.data()[name];
    return Array.isArray(value) && value.every(isBlock) ? value : [];
  }

  /** The kind of a field no case above renders (the template's `@default`). */
  protected kindOf(field: { kind: string }): string {
    return field.kind;
  }

  /**
   * The block's preview field value in `localeId`. A translatable one without a value of its own there shows the
   * default locale's, as the API serves it (`extractContent`).
   */
  previewText(content: ContentData, schema: SchemaComponent, localeId: string): string | undefined {
    if (schema.previewField) {
      const field = schema.fields?.find(it => it.name === schema.previewField);
      if (field) {
        let value = content[schema.previewField];
        if (isFieldTranslatable(field) && !this.isDefaultLocale()) {
          const translated = content[schema.previewField + '_i18n_' + localeId];
          if (translated !== undefined) value = translated;
        }
        if (typeof value === 'boolean') return value ? 'Yes' : 'No';
        if (field.kind === SchemaFieldKind.OPTION || field.kind === SchemaFieldKind.OPTIONS) return this.optionNames(field, value);
        return value as string | undefined;
      }
    }
    return undefined;
  }

  translate(fieldName: string, sourceLocale: string, targetLocale: string): void {
    // get source locale content
    // this.data()[`${field.name}_i18n_${this.selectedLocaleId()}`];
    //debugger;
    let content = '';
    if (sourceLocale === CONTENT_DEFAULT_LOCALE.id) {
      content = this.data()[fieldName] as string;
    } else {
      content = this.data()[`${fieldName}_i18n_${sourceLocale}`] as string;
    }
    if (content === undefined || content === null || content === '') {
      this.notificationService.error('No content to translate');
    } else {
      const space = this.space();
      if (!space) return;
      this.translateService
        .translate(space.id, {
          content: content,
          sourceLocale: toProviderLocale(sourceLocale, space.defaultLocale?.id),
          targetLocale: toProviderLocale(targetLocale, space.defaultLocale?.id),
        })
        .subscribe({
          next: result => {
            if (this.form.contains(fieldName)) {
              this.form.controls[fieldName].setValue(result);
            }
            this.notificationService.success('Translated');
          },
          error: err => {
            console.error(err);
            this.notificationService.error(translateErrorMessage(err, 'Could not be translated.'));
          },
        });
    }
  }
}
