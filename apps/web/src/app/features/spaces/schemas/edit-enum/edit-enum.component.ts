import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { COMMA, ENTER, SPACE } from '@angular/cdk/keycodes';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { AbstractControl, FormArray, FormBuilder, FormGroup, FormRecord, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { confirmLeavingPage, DirtyFormGuardComponent } from '@core/guards/dirty-form.guard';
import { NotificationService } from '@core/services/notification.service';
import { PlatformService } from '@core/services/platform.service';
import { SchemaService } from '@core/services/schema.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { SpaceStore } from '@core/stores/space.store';
import { serverReason } from '@core/utils/api-error';
import { formValueKey } from '@core/utils/form-value';
import { Schema, SchemaEnumValue, SchemaType, SchemaUpdate, storedSettings } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideCircleX, lucideGripVertical, lucideSave, lucideTrash } from '@ng-icons/lucide';
import { DeprecatedBadgeComponent } from '@shared/components/deprecated';
import { DEPRECATED_BADGE } from '@shared/models/schema.model';
import { CommonValidator } from '@shared/validators/common.validator';
import { LabelValidator } from '@shared/validators/label.validator';
import { HlmAccordionImports } from '@spartan-ng/helm/accordion';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmItemImports } from '@spartan-ng/helm/item';
import { HlmKbdImports } from '@spartan-ng/helm/kbd';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import { combineLatest, filter, Subscription } from 'rxjs';

import { LossQuestionService } from '../loss-dialog';
import { valueLeft } from '../shared/deprecation';
import { EditDeprecationComponent } from '../shared/edit-deprecation/edit-deprecation.component';
import { EditValueComponent } from '../shared/edit-value/edit-value.component';
import { linkDeprecation } from '../shared/link-deprecation';
import { SchemaValidator } from '../shared/schema.validator';

@Component({
  selector: 'll-schema-edit-enum',
  templateUrl: './edit-enum.component.html',
  styleUrl: './edit-enum.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown)': 'captureKeyboard($event)',
  },
  imports: [
    CommonModule,
    DeprecatedBadgeComponent,
    EditDeprecationComponent,
    HlmBadgeImports,
    HlmTabsImports,
    ReactiveFormsModule,
    DragDropModule,
    HlmAccordionImports,
    EditValueComponent,
    HlmProgressImports,
    HlmButtonImports,
    HlmIconImports,
    HlmSpinnerImports,
    HlmTooltipImports,
    HlmSheetImports,
    HlmInputGroupImports,
    HlmFieldImports,
    HlmItemImports,
    HlmInputImports,
    HlmTextareaImports,
    HlmKbdImports,
  ],
  providers: [
    provideIcons({
      lucideSave,
      lucideArrowLeft,
      lucideTrash,
      lucideGripVertical,
      lucideCircleX,
    }),
  ],
})
export class EditEnumComponent implements OnInit, DirtyFormGuardComponent {
  readonly platformService = inject(PlatformService);
  readonly fe = inject(FormErrorHandlerService);
  private readonly fb = inject(FormBuilder);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly router = inject(Router);
  private readonly schemaService = inject(SchemaService);
  private readonly spaceStore = inject(SpaceStore);
  /** The space's schemas (live, from `SpaceStore`), once they arrived: the ones a field may offer. */
  private readonly spaceSchemas$ = toObservable(
    computed(() => (this.spaceStore.schemasLoaded() ? this.spaceStore.schemas() : undefined)),
  ).pipe(filter(it => it !== undefined));
  private readonly notificationService = inject(NotificationService);
  private readonly lossQuestion = inject(LossQuestionService);

  protected readonly deprecatedBadge = DEPRECATED_BADGE;

  // Input
  spaceId = input.required<string>();
  schemaId = input.required<string>();

  entity?: Schema;
  schemas: Schema[] = [];

  selectedFieldIdx = signal<number | undefined>(undefined);

  fieldReservedNames: string[] = [];
  newFieldName = this.fb.control('', [...SchemaValidator.FIELD_ENUM_NAME, CommonValidator.reservedName(this.fieldReservedNames)]);

  //Loadings
  isLoading = signal(true);
  isSaveLoading = signal(false);
  // Subscriptions
  private destroyRef = inject(DestroyRef);
  settingsStore = inject(LocalSettingsStore);

  form: FormRecord = this.fb.record({
    displayName: this.fb.control<string | undefined>(undefined, SchemaValidator.DISPLAY_NAME),
    description: this.fb.control<string | undefined>(undefined, SchemaValidator.DESCRIPTION),
    labels: this.fb.control<string[] | undefined>([]),
    deprecated: this.fb.control<boolean | undefined>(undefined, SchemaValidator.DEPRECATED),
    deprecatedDescription: this.fb.control<string | undefined>(undefined, SchemaValidator.DEPRECATED_DESCRIPTION),
    values: this.fb.array<SchemaEnumValue>([], SchemaValidator.uniqueEnumValues),
  });

  readonly separatorKeysCodes = [ENTER, COMMA, SPACE] as const;

  constructor() {
    confirmLeavingPage(this);
    linkDeprecation(this.form);
  }

  ngOnInit(): void {
    this.loadData(this.spaceId(), this.schemaId());
  }

  loadData(spaceId: string, entityId: string): void {
    combineLatest([this.spaceSchemas$, this.schemaService.findOne(spaceId, entityId)])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ([schemas, schema]) => {
          this.schemas = schemas;
          // Live: any change to the space's schemas re-emits. Unsaved edits are kept (a reload wiped them when a
          // colleague saved another schema); the form reloads after Save.
          if (this.form.dirty) {
            this.cd.markForCheck();
            return;
          }
          if (this.isStale(schema)) return;
          this.applySchema(schema);
        },
      });
  }

  /** Fills the form from the stored schema. */
  /** The version a Save replaced: until a newer one arrives, an answer at or before it is stale. */
  private savedOver?: string;

  /**
   * A live answer older than what the form shows, or not newer than the version just saved: a refetch that started
   * before the Save and answered after it. Applying it would put the old values back (and a following edit would
   * build on them).
   */
  private isStale(schema: Schema): boolean {
    const at = Date.parse(schema.updatedAt);
    if (Number.isNaN(at)) return false;
    if (this.savedOver !== undefined && at <= Date.parse(this.savedOver)) return true;
    return this.entity !== undefined && at < Date.parse(this.entity.updatedAt);
  }

  private applySchema(schema: Schema): void {
    this.savedOver = undefined;
    // Emptied in place: the new-value validator holds this array (a new one left it checking an empty list).
    this.fieldReservedNames.length = 0;
    this.entity = schema;

    this.form.reset();
    this.form.patchValue(schema);
    if (schema.type === SchemaType.ENUM) {
      this.values.clear();
      schema.values?.forEach(it => this.addValueForm(it));
    }
    this.countDocumentsLeft();
    this.isLoading.set(false);
    this.cd.markForCheck();
  }

  /**
   * What each deprecated value, as stored, still waits for before it can be deleted, by its value. Without an entry:
   * not deprecated when last saved, or not known (yet).
   */
  protected readonly documentsLeft = signal<ReadonlyMap<string, string>>(new Map());
  private counting?: Subscription;

  private countDocumentsLeft(): void {
    this.counting?.unsubscribe();
    this.documentsLeft.set(new Map());
    const name = this.entity?.name;
    if (!(this.entity?.type === SchemaType.ENUM ? (this.entity.values ?? []) : []).some(it => it.deprecated)) return;
    this.counting = this.schemaService
      .findDeprecations(this.spaceId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: deprecations => {
          const values = deprecations.find(it => it.schema === name)?.values ?? [];
          this.documentsLeft.set(new Map(values.map(it => [it.value, valueLeft(it.documents)] as const)));
        },
        // Only a hint: the value shows as deprecated without it.
        error: (err: unknown) => console.error(err),
      });
  }

  get isFormDirty(): boolean {
    return this.form.dirty;
  }

  captureKeyboard(event: KeyboardEvent): void {
    // Ctrl + S to Save
    if (this.platformService.isActionSave(event)) {
      event.preventDefault();
      this.save();
    }
  }

  /** Why the label typed last was not added; cleared once one is. */
  readonly labelError = signal<string | undefined>(undefined);

  /**
   * Adds the typed label (Enter); an invalid or duplicate one stays in the input with the reason shown. A new array,
   * and the form marked dirty: it was pushed in place, so neither the form nor the leave guard saw the change.
   */
  addLabel(input: HTMLInputElement): void {
    const label = input.value.trim();
    if (!label) return;
    const labels: string[] = this.form.controls['labels'].value ?? [];
    const error = LabelValidator.error(label, labels);
    this.labelError.set(error);
    if (error) return;
    this.form.controls['labels'].setValue([...labels, label]);
    this.form.markAsDirty();
    input.value = '';
  }

  removeLabel(label: string): void {
    const labels: string[] = this.form.controls['labels'].value ?? [];
    this.form.controls['labels'].setValue(labels.filter(it => it !== label));
    this.form.markAsDirty();
  }

  /** What Save sends: the enum's settings from the form, and only those (the server refuses other keys). */
  private body(): SchemaUpdate {
    const value = this.form.value;
    const values: SchemaEnumValue[] | undefined = value['values'];
    return storedSettings<SchemaUpdate>({
      displayName: value['displayName'],
      description: value['description'],
      labels: value['labels'],
      deprecated: value['deprecated'],
      deprecatedDescription: value['deprecatedDescription'],
      values: values?.map(storedSettings),
    });
  }

  /** From Save until its question, if there is one, is answered: Ctrl+S asks no second one meanwhile. */
  private asking = false;

  /** Saves the form as it is now, once what the change takes off the website is accepted (`LossQuestionService`). */
  save(): void {
    const stored = this.entity;
    if (this.asking || !stored) return;
    this.asking = true;
    this.isSaveLoading.set(true);

    const sent = formValueKey(this.form.value);
    const body = this.body();
    this.lossQuestion
      .confirm(this.spaceId(), stored, { values: body.values ?? [] }, this.schemas)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(answer => {
        this.asking = false;
        if (answer?.action === 'save') return this.update({ ...body, acceptedLosses: answer.acceptedLosses }, sent);
        this.isSaveLoading.set(false);
        if (answer) {
          this.keepDeprecated(stored, answer.names);
          this.save();
        }
      });
  }

  /** Puts deleted values back where they were, deprecated. What else was edited stays. */
  private keepDeprecated(stored: Schema, names: string[]): void {
    (stored.type === SchemaType.ENUM ? (stored.values ?? []) : []).forEach((value, index) => {
      if (!names.includes(value.value)) return;
      this.addValueForm({ ...value, deprecated: true });
      const at = this.values.length - 1;
      if (index >= at) return;
      const form = this.values.at(at);
      this.values.removeAt(at);
      this.values.insert(index, form);
    });
    this.form.markAsDirty();
    this.cd.markForCheck();
  }

  private update(body: SchemaUpdate, sent: string): void {
    this.schemaService.update(this.spaceId(), this.schemaId(), body).subscribe({
      next: schema => {
        this.savedOver = this.entity?.updatedAt;
        this.notificationService.success('Schema has been updated.');
        // Edits made while the request was in flight were not sent: they stay unsaved (dirty, the leave guard warns)
        // and are not reloaded over; the next Save sends them.
        if (formValueKey(this.form.value) !== sent) return;
        // Saved: live updates may reload the form again; it shows what was stored.
        // The answer is the schema as stored.
        this.form.markAsPristine();
        if (!this.isStale(schema)) this.applySchema(schema);
      },
      error: (err: unknown) => {
        // A refusal (400, 409) carries the server's reason.
        const reason = err instanceof HttpErrorResponse && (err.status === 400 || err.status === 409) ? serverReason(err) : undefined;
        if (reason) {
          this.notificationService.error('Schema can not be updated.', { description: reason });
        } else {
          this.notificationService.error('Schema can not be updated.');
        }
        this.stopSaveLoading();
      },
      complete: () => this.stopSaveLoading(),
    });
  }

  /** After a save, failed or not (an error ends the request without `complete`): Save works again. */
  private stopSaveLoading(): void {
    setTimeout(() => {
      this.isSaveLoading.set(false);
      this.cd.markForCheck();
    }, 1000);
  }

  back(): void {
    this.router.navigate(['features', 'spaces', this.spaceId(), 'schemas']);
  }

  get values(): FormArray<FormGroup> {
    return this.form.controls['values'] as FormArray<FormGroup>;
  }

  valueControlAt(index: number, controlName: string): AbstractControl | undefined {
    return this.values.at(index)?.controls[controlName];
  }

  selectComponent(index: number) {
    this.selectedFieldIdx.set(index);
  }

  removeComponent(event: MouseEvent, index: number) {
    // Prevent Default
    event.preventDefault();
    event.stopImmediatePropagation();
    // Remove name from reserved names
    const cValue = this.valueControlAt(index, 'name')?.value;
    if (cValue) {
      const idx = this.fieldReservedNames.indexOf(cValue);
      if (idx !== -1) {
        this.fieldReservedNames.splice(idx, 1);
      }
    }
    // Remove Component
    this.values?.removeAt(index);
    this.form.markAsDirty();
  }

  /** Adds the form of a stored value, or of a new one named as typed, which opens. */
  addValueForm(element?: SchemaEnumValue): void {
    const { name, value, deprecated, deprecatedDescription } =
      element ??
      ({
        name: this.newFieldName.value || '',
        value: this.newFieldName.value || '',
      } as SchemaEnumValue);
    const valueForm = this.fb.group({
      name: this.fb.control(name, [...SchemaValidator.FIELD_ENUM_NAME, CommonValidator.reservedName(this.fieldReservedNames, name)]),
      value: this.fb.control(value, SchemaValidator.FIELD_ENUM_VALUE),
      deprecated: this.fb.control<boolean | undefined>(deprecated, SchemaValidator.DEPRECATED),
      deprecatedDescription: this.fb.control<string | undefined>(deprecatedDescription, SchemaValidator.DEPRECATED_DESCRIPTION),
    });
    linkDeprecation(valueForm);
    this.values.push(valueForm);
    this.fieldReservedNames.push(name);
    if (element) return;
    this.newFieldName.reset();
    this.selectComponent(this.values.length - 1);
    this.form.markAsDirty();
  }

  // Drag and Drop
  fieldDropDrop(event: CdkDragDrop<string[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    const tmp = this.values.at(event.previousIndex);
    this.values.removeAt(event.previousIndex);
    this.values.insert(event.currentIndex, tmp);
    this.form.markAsDirty();
  }
}
