import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { isHttpUrl, USER_DISPLAY_NAME_MAX_LENGTH, USER_PHOTO_URL_MAX_LENGTH } from '@localess/shared';

/** Spaces around are removed by the server, so they are fine here too; empty is no avatar. */
function httpUrl(control: AbstractControl): ValidationErrors | null {
  const value = String(control.value ?? '').trim();
  return !value || isHttpUrl(value) ? null : { httpUrl: true };
}

/** A user's own fields, the same in Admin → Users → Add User and in Me → Update Profile. */
export class UserValidator {
  public static readonly DISPLAY_NAME_MAX_LENGTH = USER_DISPLAY_NAME_MAX_LENGTH;

  /** Optional. */
  public static DISPLAY_NAME: ValidatorFn[] = [Validators.maxLength(USER_DISPLAY_NAME_MAX_LENGTH)];

  /** Optional. */
  public static PHOTO_URL: ValidatorFn[] = [httpUrl, Validators.maxLength(USER_PHOTO_URL_MAX_LENGTH)];
}
