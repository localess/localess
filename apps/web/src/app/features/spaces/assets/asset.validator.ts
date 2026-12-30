import { ValidatorFn, Validators } from '@angular/forms';
import { CommonValidator } from '@shared/validators/common.validator';

export class AssetValidator {
  /**
   * The name of a file or a folder, 1 to 250 characters. Upload takes a file's name as it is, so a dialog must not
   * refuse a short one or one with spaces around it: Save would stay disabled for a change to the alt text only. The
   * server trims the name.
   */
  public static NAME: ValidatorFn[] = [CommonValidator.requiredText, Validators.maxLength(250)];
}
