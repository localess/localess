import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import {
  AssetFileType,
  Schema,
  SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH,
  SCHEMA_FIELD_NAME_MAX_LENGTH,
  SchemaFieldKind,
  SchemaType,
} from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCalendar,
  lucideClock,
  lucideFile,
  lucideFileDigit,
  lucideFileImage,
  lucideFileMusic,
  lucideFileSymlink,
  lucideFileText,
  lucideFileVideoCamera,
  lucideInfo,
  lucideLink,
  lucideList,
  lucidePalette,
  lucidePaperclip,
  lucidePencil,
  lucidePencilOff,
  lucidePencilRuler,
  lucideTextInitial,
  lucideToggleLeft,
  lucideToyBrick,
  lucideType,
} from '@ng-icons/lucide';
import { tablerMarkdown, tablerNumber } from '@ng-icons/tabler-icons';
import { DeprecatedChoiceComponent, DeprecationMessageComponent, toChoices } from '@shared/components/deprecated';
import { ChipRemoveLabelDirective } from '@shared/directives/chip-remove-label.directive';
import { assetFileTypeDescriptions, deprecationText, schemaFieldKindDescriptions, sortSchema } from '@shared/models/schema.model';
import { HlmAccordionImports } from '@spartan-ng/helm/accordion';
import { HlmComboboxImports } from '@spartan-ng/helm/combobox';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';

import { EditDeprecationComponent } from '../edit-deprecation/edit-deprecation.component';
import { SchemaValidator } from '../schema.validator';

/** What a field's form says of the schemas it names. */
type FieldChoices = { source?: string; schemas?: string[] | null };

@Component({
  selector: 'll-schema-field-edit',
  templateUrl: './edit-field.component.html',
  styleUrls: ['./edit-field.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    EditDeprecationComponent,
    DeprecatedChoiceComponent,
    DeprecationMessageComponent,
    ReactiveFormsModule,
    HlmAccordionImports,
    CommonModule,
    HlmFieldImports,
    HlmIconImports,
    HlmInputImports,
    HlmTooltipImports,
    HlmInputGroupImports,
    HlmSelectImports,
    HlmComboboxImports,
    ChipRemoveLabelDirective,
    HlmSwitchImports,
    HlmTextareaImports,
  ],
  providers: [
    provideIcons({
      lucideInfo,
      lucidePencil,
      lucidePencilOff,
      lucideType,
      lucideTextInitial,
      lucidePencilRuler,
      tablerMarkdown,
      tablerNumber,
      lucidePalette,
      lucideCalendar,
      lucideClock,
      lucideToggleLeft,
      lucideList,
      lucideLink,
      lucideFileSymlink,
      lucidePaperclip,
      lucideToyBrick,
      lucideFile,
      lucideFileImage,
      lucideFileVideoCamera,
      lucideFileMusic,
      lucideFileText,
      lucideFileDigit,
    }),
  ],
})
export class EditFieldComponent {
  readonly fe = inject(FormErrorHandlerService);
  private readonly fb = inject(FormBuilder);
  readonly TRANSLATABLE_FIELDS = [
    'text',
    'textarea',
    'richtext',
    'markdown',
    'number',
    'color',
    'date',
    'datetime',
    'boolean',
    'option',
    'options',
    'link',
    'asset',
    'assets',
  ];

  // Input
  readonly form = input<FormGroup>(this.fb.group({}));
  schemas = input.required<Schema[]>();

  fieldKinds = Object.values(SchemaFieldKind);
  assetTypes = Object.values(AssetFileType);

  /** A field kind's and an asset file type's name, icon and description (typed keys: form values are untyped). */
  protected readonly nameMaxLength = SCHEMA_FIELD_NAME_MAX_LENGTH;
  protected readonly displayNameMaxLength = SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH;
  protected readonly fieldKindDescription = (kind: SchemaFieldKind) => schemaFieldKindDescriptions[kind];
  protected readonly fileTypeDescription = (type: AssetFileType) => assetFileTypeDescriptions[type];
  nameReadonly = true;
  // Schemas
  nodeSchemas = computed(() =>
    this.schemas()
      .filter(it => it.type === SchemaType.NODE)
      .sort(sortSchema),
  );
  enumSchemas = computed(() =>
    this.schemas()
      .filter(it => it.type === SchemaType.ENUM)
      .sort(sortSchema),
  );

  /** The schemas the field named when its panel opened: a deprecated one can be picked again after a wrong click. */
  private readonly namedAtFirst = computed(() => {
    const value = this.form().value as FieldChoices;
    return new Set([value.source, ...(value.schemas ?? [])]);
  });

  constructor() {
    // Read as soon as there is a form: the list may open only after a schema was taken out by its chip.
    effect(() => void this.namedAtFirst());
  }

  /** The schemas to allow and the enums to take as source: a deprecated one is shown last, not for a field without it. */
  protected readonly nodeChoices = computed(() => toChoices(this.nodeSchemas(), it => this.namedAtFirst().has(it.name)));
  protected readonly enumChoices = computed(() => toChoices(this.enumSchemas(), it => this.namedAtFirst().has(it.name)));

  /** The field's enum, or the schemas it allows, that are deprecated: "Old Colors is deprecated: Use Brand Colors". */
  protected deprecatedChoices(): string[] {
    const { source, schemas = [] } = this.form().value as FieldChoices;
    const named = [source, ...(schemas ?? [])];
    return this.schemas()
      .filter(it => it.deprecated && named.includes(it.name))
      .map(it => deprecationText(it.displayName || it.name, it));
  }

  // Fields refer to schemas by name (`schemas`, `source`).
  schemaIdToString = (name: string): string => {
    const schema = this.nodeSchemas().find(s => s.name === name);
    return schema?.displayName || schema?.name || name;
  };

  enumSchemaIdToString = (id: string): string => {
    const schema = this.enumSchemas().find(s => s.name === id);
    return schema?.displayName ? `${schema.name} (${schema.displayName})` : (schema?.name ?? id);
  };

  settingsStore = inject(LocalSettingsStore);

  get options(): FormArray<FormGroup> | undefined {
    return this.form().controls['options'] as FormArray<FormGroup>;
  }

  selectFieldKind(value: SchemaFieldKind): void {
    switch (value) {
      case SchemaFieldKind.TEXT:
      case SchemaFieldKind.TEXTAREA:
      case SchemaFieldKind.RICH_TEXT:
      case SchemaFieldKind.MARKDOWN: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        this.form().addControl('minLength', this.fb.control<number | undefined>(undefined, SchemaValidator.FIELD_MIN_LENGTH));
        this.form().addControl('maxLength', this.fb.control<number | undefined>(undefined, SchemaValidator.FIELD_MAX_LENGTH));
        // REMOVE
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('slug');
        break;
      }
      case SchemaFieldKind.NUMBER: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        this.form().addControl('minValue', this.fb.control<number | undefined>(undefined, SchemaValidator.FIELD_MIN_VALUE));
        this.form().addControl('maxValue', this.fb.control<number | undefined>(undefined, SchemaValidator.FIELD_MAX_VALUE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('slug');
        break;
      }
      case SchemaFieldKind.COLOR: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('slug');
        break;
      }

      case SchemaFieldKind.DATE: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.DATETIME: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.BOOLEAN: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.OPTION: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        this.form().addControl('source', this.fb.control<string>('', SchemaValidator.FIELD_OPTION_SOURCE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Options
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.OPTIONS: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        this.form().addControl('source', this.fb.control<string>('', SchemaValidator.FIELD_OPTION_SOURCE));
        this.form().addControl('minValues', this.fb.control<number | undefined>(undefined, SchemaValidator.FIELD_MIN_VALUES));
        this.form().addControl('maxValues', this.fb.control<number | undefined>(undefined, SchemaValidator.FIELD_MAX_VALUES));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.LINK: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.REFERENCE:
      case SchemaFieldKind.REFERENCES: {
        // ADD
        this.form().addControl('path', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_REFERENCE_PATH));
        // REMOVE
        this.form().removeControl('translatable');
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Asset & Assets
        this.form().removeControl('fileType');
        break;
      }
      case SchemaFieldKind.ASSET: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        this.form().addControl('fileType', this.fb.control<AssetFileType | undefined>(AssetFileType.ANY, SchemaValidator.FIELD_FILE_TYPES));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.ASSETS: {
        // ADD
        this.form().addControl('translatable', this.fb.control<boolean | undefined>(undefined, SchemaValidator.FIELD_TRANSLATABLE));
        this.form().addControl('fileType', this.fb.control<AssetFileType | undefined>(AssetFileType.ANY, SchemaValidator.FIELD_FILE_TYPES));
        // REMOVE
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Schema
        this.form().removeControl('schemas');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.SCHEMA: {
        // ADD
        // [], not undefined: the multi-select adds to the array, and could pick nothing (required still fails on []).
        this.form().addControl('schemas', this.fb.control<string[]>([], Validators.required));
        // REMOVE
        this.form().removeControl('translatable');
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
      case SchemaFieldKind.SCHEMAS: {
        // ADD
        // [], not undefined: the multi-select adds to the array, and could pick nothing (required still fails on []).
        this.form().addControl('schemas', this.fb.control<string[]>([], Validators.required));
        // REMOVE
        this.form().removeControl('translatable');
        // Text & TextArea & RichTex & Markdown
        this.form().removeControl('minLength');
        this.form().removeControl('maxLength');
        // Number
        this.form().removeControl('minValue');
        this.form().removeControl('maxValue');
        // Option & Options
        this.form().removeControl('source');
        this.form().removeControl('options');
        this.form().removeControl('minValues');
        this.form().removeControl('maxValues');
        // Asset & Assets
        this.form().removeControl('fileType');
        // Reference
        this.form().removeControl('path');
        break;
      }
    }
  }
}
