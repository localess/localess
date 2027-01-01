import { FormBuilder, FormGroup, ValidatorFn } from '@angular/forms';
import { assetFieldFileType, AssetFileType, SchemaField, SchemaFieldAsset, SchemaFieldAssets, SchemaFieldKind } from '@localess/shared';

import { SchemaValidator } from './schema.validator';

/** A setting only some field kinds have: a control of the field's form. */
interface FieldSetting {
  validators: ValidatorFn[];
  /** The value of a field that has none stored; none: `undefined`. */
  initial?: unknown;
  /** The value shown for a stored field, where it is not the stored one. */
  stored?: (field: SchemaField) => unknown;
}

const FIELD_SETTINGS = {
  translatable: { validators: SchemaValidator.FIELD_TRANSLATABLE },
  minLength: { validators: SchemaValidator.FIELD_MIN_LENGTH },
  maxLength: { validators: SchemaValidator.FIELD_MAX_LENGTH },
  minValue: { validators: SchemaValidator.FIELD_MIN_VALUE },
  maxValue: { validators: SchemaValidator.FIELD_MAX_VALUE },
  minDate: { validators: SchemaValidator.FIELD_MIN_DATE },
  maxDate: { validators: SchemaValidator.FIELD_MAX_DATE },
  minValues: { validators: SchemaValidator.FIELD_MIN_VALUES },
  maxValues: { validators: SchemaValidator.FIELD_MAX_VALUES },
  source: { validators: SchemaValidator.FIELD_OPTION_SOURCE, initial: '' },
  // [], not undefined: the multi-select adds to the array, and could pick nothing (required still fails on []).
  schemas: { validators: SchemaValidator.FIELD_SCHEMAS, initial: [] },
  path: { validators: SchemaValidator.FIELD_REFERENCE_PATH },
  fileType: {
    validators: SchemaValidator.FIELD_FILE_TYPES,
    initial: AssetFileType.ANY,
    stored: field => assetFieldFileType(field as SchemaFieldAsset | SchemaFieldAssets),
  },
} satisfies Record<string, FieldSetting>;

type FieldSettingName = keyof typeof FIELD_SETTINGS;

const SETTING_NAMES = Object.keys(FIELD_SETTINGS) as FieldSettingName[];

/** The settings of each field kind, besides those every field has (name, kind, display name, required, …). */
const SETTINGS_OF_KIND: Record<SchemaFieldKind, readonly FieldSettingName[]> = {
  [SchemaFieldKind.TEXT]: ['translatable', 'minLength', 'maxLength'],
  [SchemaFieldKind.TEXTAREA]: ['translatable', 'minLength', 'maxLength'],
  [SchemaFieldKind.RICH_TEXT]: ['translatable', 'minLength', 'maxLength'],
  [SchemaFieldKind.MARKDOWN]: ['translatable', 'minLength', 'maxLength'],
  [SchemaFieldKind.NUMBER]: ['translatable', 'minValue', 'maxValue'],
  [SchemaFieldKind.COLOR]: ['translatable'],
  [SchemaFieldKind.DATE]: ['translatable', 'minDate', 'maxDate'],
  [SchemaFieldKind.DATETIME]: ['translatable', 'minDate', 'maxDate'],
  [SchemaFieldKind.BOOLEAN]: ['translatable'],
  [SchemaFieldKind.OPTION]: ['translatable', 'source'],
  [SchemaFieldKind.OPTIONS]: ['translatable', 'source', 'minValues', 'maxValues'],
  [SchemaFieldKind.LINK]: ['translatable'],
  [SchemaFieldKind.REFERENCE]: ['path'],
  [SchemaFieldKind.REFERENCES]: ['path', 'minValues', 'maxValues'],
  [SchemaFieldKind.ASSET]: ['translatable', 'fileType'],
  [SchemaFieldKind.ASSETS]: ['translatable', 'fileType', 'minValues', 'maxValues'],
  [SchemaFieldKind.SCHEMA]: ['schemas'],
  [SchemaFieldKind.SCHEMAS]: ['schemas', 'minValues', 'maxValues'],
};

/** Whether a field of `kind` has the setting. */
export const hasSetting = (kind: SchemaFieldKind, name: FieldSettingName): boolean => SETTINGS_OF_KIND[kind]?.includes(name) ?? false;

/** A date limit in the format of `kind`: the whole day of a date, for a date and time; the day of a date and time, for a date. */
function dateLimitFor(kind: SchemaFieldKind, name: 'minDate' | 'maxDate', value: string): string {
  const day = value.slice(0, 10);
  if (kind === SchemaFieldKind.DATE) return day;
  return value === day ? `${day}T${name === 'minDate' ? '00:00' : '23:59'}` : value;
}

/**
 * Gives a field's form the settings of `kind` and takes away those of the kind it had; one that both have keeps its
 * value. `field`: the stored field, for a form that is being built.
 */
export function applyKindSettings(fb: FormBuilder, form: FormGroup, kind: SchemaFieldKind, field?: SchemaField): void {
  for (const name of SETTING_NAMES) {
    if (!hasSetting(kind, name)) {
      form.removeControl(name);
    } else if (!form.contains(name)) {
      const setting: FieldSetting = FIELD_SETTINGS[name];
      const stored = field && (setting.stored ? setting.stored(field) : (field as unknown as Record<string, unknown>)[name]);
      form.addControl(name, fb.control(stored ?? structuredClone(setting.initial), setting.validators));
    } else if (name === 'minDate' || name === 'maxDate') {
      const control = form.controls[name];
      if (typeof control.value === 'string' && control.value) control.setValue(dateLimitFor(kind, name, control.value));
    }
  }
}

/**
 * Keeps Required off, and not to be turned on, while the field is deprecated: the server refuses both together
 * (`DEPRECATED_REQUIRED`). Deprecated turned off again before a save, the field is as required as it was.
 */
export function linkRequiredToDeprecated(form: FormGroup): void {
  const { required, deprecated } = form.controls;
  let before: unknown;
  const follow = (): void => {
    if (deprecated.value && required.enabled) {
      before = required.value;
      required.setValue(false);
      required.disable();
    } else if (!deprecated.value && required.disabled) {
      required.enable();
      required.setValue(before);
    }
  };
  follow();
  // Both controls are the form's own: they go together.
  deprecated.valueChanges.subscribe(follow);
}
