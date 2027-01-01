import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import {
  DESCRIPTION_MAX_LENGTH,
  isReservedSchemaName,
  RESERVED_SCHEMA_PREFIX,
  SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH,
  SCHEMA_FIELD_NAME_MAX_LENGTH,
  SCHEMA_NAME_MAX_LENGTH,
  SCHEMA_NAME_PATTERN,
  schemaFieldRangeProblems,
  schemaTypeName,
  schemaTypeNameClash,
} from '@localess/shared';
import { CommonPattern, CommonValidator } from '@shared/validators/common.validator';

const SCHEMA_RESERVED_FIELD_NAMES = ['_id', '_schema'];

export class SchemaValidator {
  /** A schema's name: the rule the server checks (`zSchemaName`, @localess/shared). */
  public static ID: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpace,
    Validators.pattern(SCHEMA_NAME_PATTERN),
    (control: AbstractControl): ValidationErrors | null =>
      typeof control.value === 'string' && control.value && isReservedSchemaName(control.value)
        ? { reservedPrefix: { prefix: RESERVED_SCHEMA_PREFIX } }
        : null,
    Validators.minLength(2),
    Validators.maxLength(SCHEMA_NAME_MAX_LENGTH),
  ];

  /**
   * A schema's name takes a type name (`schemaTypeName`) none of `names` takes, as the server checks: `hero-banner` and
   * `HeroBanner` both take `HeroBanner`, and `herobanner` differs only in case. `own` is the renamed schema's current
   * name, which may share it.
   */
  public static typeNameFree(names: string[], own?: string): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      if (typeof control.value !== 'string' || !control.value) return null;
      const other = schemaTypeNameClash(
        control.value,
        names.filter(it => it !== own),
      );
      return other ? { typeNameTaken: { typeName: schemaTypeName(control.value), other, otherTypeName: schemaTypeName(other) } } : null;
    };
  }

  /** On an enum's values (a FormArray of `{ name, value }` groups): the first `value` used twice, as the server refuses it. */
  public static uniqueEnumValues: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
    const values: unknown[] = Array.isArray(control.value) ? control.value.map((it: { value?: unknown } | null) => it?.value) : [];
    const repeated = values.find((value, index) => typeof value === 'string' && value !== '' && values.indexOf(value) !== index);
    return repeated === undefined ? null : { duplicateEnumValue: { value: repeated } };
  };

  /**
   * On a field's form: a minimum above its maximum, or a limit that is no date of the field's kind
   * (`schemaFieldRangeProblems`); each number input checks its own sign.
   */
  public static fieldRange: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
    const problem = schemaFieldRangeProblems(control.value ?? {}).find(it => it.kind === 'order' || it.kind === 'format');
    if (!problem) return null;
    // The dates have other names in the form.
    const ofDates = problem.kind === 'order' && problem.key === 'minDate';
    return { fieldRange: { message: ofDates ? 'Earliest is after Latest: no value can satisfy both' : problem.message } };
  };

  public static TYPE: ValidatorFn[] = [Validators.required];

  public static DESCRIPTION: ValidatorFn[] = [Validators.maxLength(DESCRIPTION_MAX_LENGTH)];

  public static DISPLAY_NAME: ValidatorFn[] = [CommonValidator.noSpaceAround, Validators.maxLength(50)];

  public static LABEL: ValidatorFn[] = [CommonValidator.noSpace, Validators.minLength(2), Validators.maxLength(50)];

  // Component
  public static FIELD_NAME: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpace,
    Validators.pattern(CommonPattern.JSON_NAME),
    Validators.pattern(CommonPattern.SCHEMA_FIELD_NAME_TRANSLATION),
    CommonValidator.reservedName(SCHEMA_RESERVED_FIELD_NAMES),
    Validators.minLength(2),
    Validators.maxLength(SCHEMA_FIELD_NAME_MAX_LENGTH),
  ];

  public static FIELD_KIND: ValidatorFn[] = [Validators.required];

  public static FIELD_DISPLAY_NAME: ValidatorFn[] = [
    CommonValidator.noSpaceAround,
    Validators.maxLength(SCHEMA_FIELD_DISPLAY_NAME_MAX_LENGTH),
  ];

  public static FIELD_REQUIRED: ValidatorFn[] = [];

  public static FIELD_TRANSLATABLE: ValidatorFn[] = [];

  public static FIELD_DESCRIPTION: ValidatorFn[] = [Validators.maxLength(DESCRIPTION_MAX_LENGTH)];

  public static DEPRECATED: ValidatorFn[] = [];

  public static DEPRECATED_DESCRIPTION: ValidatorFn[] = [Validators.maxLength(DESCRIPTION_MAX_LENGTH)];

  public static FIELD_MIN_VALUE: ValidatorFn[] = [];

  public static FIELD_MAX_VALUE: ValidatorFn[] = [];

  /** A length or a count: a whole number (`schemaFieldRangeProblems`, `fraction`). */
  public static wholeNumber: ValidatorFn = (control: AbstractControl): ValidationErrors | null =>
    typeof control.value === 'number' && !Number.isInteger(control.value) ? { wholeNumber: true } : null;

  public static FIELD_MIN_VALUES: ValidatorFn[] = [Validators.min(0), SchemaValidator.wholeNumber];

  public static FIELD_MAX_VALUES: ValidatorFn[] = [Validators.min(0), SchemaValidator.wholeNumber];

  public static FIELD_MIN_LENGTH: ValidatorFn[] = [Validators.min(0), SchemaValidator.wholeNumber];

  public static FIELD_MAX_LENGTH: ValidatorFn[] = [Validators.min(0), SchemaValidator.wholeNumber];

  /** Empty on purpose: `fieldRange` checks both dates, as their format depends on the field's kind. */
  public static FIELD_MIN_DATE: ValidatorFn[] = [];

  public static FIELD_MAX_DATE: ValidatorFn[] = [];

  public static FIELD_OPTION_SOURCE: ValidatorFn[] = [Validators.required];

  public static FIELD_ENUM_NAME: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpaceAround,
    Validators.minLength(1),
    Validators.maxLength(50),
  ];

  public static FIELD_ENUM_VALUE: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpace,
    Validators.pattern(CommonPattern.ENUM_VALUE),
    Validators.minLength(1),
    Validators.maxLength(50),
  ];

  public static FIELD_SCHEMAS: ValidatorFn[] = [Validators.required];

  public static FIELD_FILE_TYPES: ValidatorFn[] = [];

  public static FIELD_REFERENCE_PATH: ValidatorFn[] = [CommonValidator.noSpaceAround];
}
