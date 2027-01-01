import { AbstractControl, FormArray, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { EMAIL_PATTERN, PASSWORD_MIN_LENGTH, SHORT_NAME_MAX_LENGTH, SHORT_NAME_MIN_LENGTH } from '@localess/shared';

function isEmptyInputValue(value: any): boolean {
  /**
   * Check if the object is a string or array before evaluating the length attribute.
   * This avoids falsely rejecting objects that contain a custom length attribute.
   * For example, the object {id: 1, length: 0, width: 0} should not be returned as empty.
   */
  return value == null || ((typeof value === 'string' || Array.isArray(value)) && value.length === 0);
}

export class CommonValidator {
  /** The name of a space, an environment, an API token or a webhook, with the server's limits (`zShortName`). */
  static readonly SHORT_NAME: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpaceAround,
    Validators.minLength(SHORT_NAME_MIN_LENGTH),
    Validators.maxLength(SHORT_NAME_MAX_LENGTH),
  ];

  /** An email address, with the server's check (`zEmail`): `a@b` is refused, spaces around are removed by the server. */
  static readonly EMAIL: ValidatorFn[] = [Validators.required, CommonValidator.email];

  /** A password someone chooses, with the server's limit; one they sign in with is only `required`. */
  static readonly NEW_PASSWORD: ValidatorFn[] = [Validators.required, Validators.minLength(PASSWORD_MIN_LENGTH)];

  static email(control: AbstractControl): ValidationErrors | null {
    if (isEmptyInputValue(control.value)) return null; // `required` reports empty values
    return EMAIL_PATTERN.test(String(control.value).trim()) ? null : { email: true };
  }

  static noSpace(control: AbstractControl): ValidationErrors | null {
    if (isEmptyInputValue(control.value)) {
      return null; // don't validate empty values to allow optional controls
    }
    if ((control.value as string).indexOf(' ') >= 0) {
      return { noSpace: true };
    }
    return null;
  }

  static noSpaceAtStart(control: AbstractControl): ValidationErrors | null {
    if (isEmptyInputValue(control.value)) {
      return null; // don't validate empty values to allow optional controls
    }
    if ((control.value as string).startsWith(' ')) {
      return { noSpaceAtStart: true };
    }
    return null;
  }

  static noSpaceAtEnd(control: AbstractControl): ValidationErrors | null {
    if (isEmptyInputValue(control.value)) {
      return null; // don't validate empty values to allow optional controls
    }
    if ((control.value as string).endsWith(' ')) {
      return { noSpaceAtEnd: true };
    }
    return null;
  }

  static noSpaceAround(control: AbstractControl): ValidationErrors | null {
    if (isEmptyInputValue(control.value)) {
      return null; // don't validate empty values to allow optional controls
    }
    // As the server checks it: a tab or a non-breaking space, pasted with the text, is one too.
    if ((control.value as string).trim() !== control.value) {
      return { noSpaceAround: true };
    }
    return null;
  }

  /** `Validators.required` for a text the server trims: only spaces is empty too. */
  static requiredText(control: AbstractControl): ValidationErrors | null {
    return isEmptyInputValue(control.value) || !(control.value as string).trim() ? { required: true } : null;
  }

  static requireObject(control: AbstractControl): ValidationErrors | null {
    if (typeof control.value === 'string') {
      return { requireObject: true };
    }
    return null;
  }

  // TODO Review SLUG pattern
  static reservedName(names: string[], ownSkip?: string): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      if (isEmptyInputValue(control.value)) {
        return null; // don't validate empty values to allow optional controls
      }
      if (ownSkip && ownSkip.toLowerCase() === control.value.toLowerCase()) {
        return null;
      }
      if (names.some(it => it.toLowerCase() === control.value.toLowerCase())) {
        return { reservedName: true };
      }
      return null;
    };
  }

  static minLength(min: number): ValidatorFn | any {
    return (control: AbstractControl[]) => {
      if (!(control instanceof FormArray)) return;
      return control.length < min ? { minlength: { requiredLength: min, actualLength: control.length } } : null;
    };
  }
}

/** No `+` at the ends: each would match the same text in many ways, and a long text that breaks the pattern would freeze the page. */
export enum CommonPattern {
  JSON_NAME = '[a-z][a-zA-Z0-9_]*[a-zA-Z0-9]',
  ID = '[a-zA-Z][a-zA-Z0-9-_.]*[a-zA-Z0-9]',
  SCHEMA_FIELD_NAME_TRANSLATION = '^(?!.*_i18n_).+$',
  // SCHEMA_ENUM_VALUE_PATTERN: a single letter, or a letter first and a letter or digit last.
  ENUM_VALUE = '[a-zA-Z]([a-zA-Z0-9-_]*[a-zA-Z0-9])?',
  //URL = ''//'(http:\/\/www\.|https:\/\/www\.|http:\/\/|https:\/\/)?[a-z0-9]+([\-\.]{1}[a-z0-9]+)*\.[a-z]{2,5}(:[0-9]{1,5})?(\/.*)?'
}
