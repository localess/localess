import { FormBuilder, FormGroup, ValidatorFn } from '@angular/forms';
import {
  assetFieldFileType,
  AssetFileType,
  SchemaField,
  SchemaFieldAsset,
  SchemaFieldAssets,
  SchemaFieldBase,
  SchemaFieldKind,
} from '@localess/shared';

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

/**
 * The settings of each field kind, besides those every field has (name, kind, display name, required, …). Typed by kind: a setting
 * the model gives a kind, or takes from it, fails to compile here, as it does in the SDK's `validate()`.
 */
const SETTINGS_OF_KIND: {
  [K in SchemaFieldKind]: Record<Exclude<keyof Extract<SchemaField, { kind: K }>, keyof SchemaFieldBase>, true>;
} = {
  [SchemaFieldKind.TEXT]: { translatable: true, minLength: true, maxLength: true },
  [SchemaFieldKind.TEXTAREA]: { translatable: true, minLength: true, maxLength: true },
  [SchemaFieldKind.RICH_TEXT]: { translatable: true, minLength: true, maxLength: true },
  [SchemaFieldKind.MARKDOWN]: { translatable: true, minLength: true, maxLength: true },
  [SchemaFieldKind.NUMBER]: { translatable: true, minValue: true, maxValue: true },
  [SchemaFieldKind.COLOR]: { translatable: true },
  [SchemaFieldKind.DATE]: { translatable: true, minDate: true, maxDate: true },
  [SchemaFieldKind.DATETIME]: { translatable: true, minDate: true, maxDate: true },
  [SchemaFieldKind.BOOLEAN]: { translatable: true },
  [SchemaFieldKind.OPTION]: { translatable: true, source: true },
  [SchemaFieldKind.OPTIONS]: { translatable: true, source: true, minValues: true, maxValues: true },
  [SchemaFieldKind.LINK]: { translatable: true },
  [SchemaFieldKind.REFERENCE]: { path: true },
  [SchemaFieldKind.REFERENCES]: { path: true, minValues: true, maxValues: true },
  [SchemaFieldKind.ASSET]: { translatable: true, fileType: true },
  [SchemaFieldKind.ASSETS]: { translatable: true, fileType: true, minValues: true, maxValues: true },
  [SchemaFieldKind.SCHEMA]: { schemas: true },
  [SchemaFieldKind.SCHEMAS]: { schemas: true, minValues: true, maxValues: true },
};

/** Whether a field of `kind` has the setting. */
export const hasSetting = (kind: SchemaFieldKind, name: FieldSettingName): boolean => Object.hasOwn(SETTINGS_OF_KIND[kind] ?? {}, name);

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

/** Gives a field's form the settings of its kind, now and however its Kind is changed (by mouse, by keyboard). */
export function linkSettingsToKind(fb: FormBuilder, form: FormGroup, field?: SchemaField): void {
  const { kind } = form.controls;
  applyKindSettings(fb, form, kind.value as SchemaFieldKind, field);
  // Both controls are the form's own: they go together.
  kind.valueChanges.subscribe(value => applyKindSettings(fb, form, value as SchemaFieldKind));
}
