import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { isEmptyRichText } from '@localess/shared';
import { CommonPattern, CommonValidator } from '@shared/validators/common.validator';

import { richTextLength } from './content.utils';

export class ContentValidator {
  /** Name and slug limit, shared by the add and edit dialogs (counter, `maxlength`, validator). */
  public static readonly MAX_LENGTH = 250;

  public static NAME: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpaceAround,
    Validators.minLength(2),
    Validators.maxLength(ContentValidator.MAX_LENGTH),
  ];

  public static SLUG: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpace,
    Validators.pattern(CommonPattern.URL_SLUG),
    Validators.minLength(2),
    Validators.maxLength(ContentValidator.MAX_LENGTH),
  ];

  public static SCHEMA: ValidatorFn[] = [Validators.required];

  /** A RICH_TEXT field's `required`: a document of empty paragraphs is empty (`isEmptyRichText`). */
  /**
   * A link URL that runs script when followed (`javascript:`, `data:`, `vbscript:`), refused as @localess/client's
   * `findLink` neutralises it. Browsers ignore whitespace and control characters in a scheme, so they are too.
   */
  public static safeUrl: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
    const value: unknown = control.value;
    if (typeof value !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const scheme = /^(javascript|data|vbscript):/i.exec(value.replace(/[\u0000-\u0020\u007f]/g, ''));
    return scheme ? { unsafeUrl: { scheme: scheme[1].toLowerCase() } } : null;
  };

  public static richTextRequired: ValidatorFn = (control: AbstractControl): ValidationErrors | null =>
    isEmptyRichText(control.value) ? { required: true } : null;

  /** A RICH_TEXT field's `minLength`/`maxLength`, over its text characters (`richTextLength`); an empty value passes. */
  public static richTextLength(min?: number, max?: number): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      if (isEmptyRichText(control.value)) return null;
      const actualLength = richTextLength(control.value);
      if (min && actualLength < min) return { minlength: { requiredLength: min, actualLength } };
      if (max && actualLength > max) return { maxlength: { requiredLength: max, actualLength } };
      return null;
    };
  }
}
