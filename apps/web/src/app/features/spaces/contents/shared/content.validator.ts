import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import {
  CONTENT_SLUG_MAX_LENGTH,
  CONTENT_SLUG_PATTERN,
  dateLimitBroken,
  entryLimitBroken,
  EntryLimits,
  isEmptyRichText,
  ITEM_NAME_MAX_LENGTH,
  SchemaFieldDateLimits,
} from '@localess/shared';
import { CommonValidator } from '@shared/validators/common.validator';

import { richTextLength } from './content.utils';

export class ContentValidator {
  /** Limits shared by the add and edit dialogs (counter, `maxlength`, validator). */
  public static readonly NAME_MAX_LENGTH = ITEM_NAME_MAX_LENGTH;
  public static readonly SLUG_MAX_LENGTH = CONTENT_SLUG_MAX_LENGTH;

  public static NAME: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpaceAround,
    Validators.maxLength(ContentValidator.NAME_MAX_LENGTH),
  ];

  public static SLUG: ValidatorFn[] = [
    Validators.required,
    CommonValidator.noSpace,
    Validators.pattern(CONTENT_SLUG_PATTERN),
    Validators.maxLength(ContentValidator.SLUG_MAX_LENGTH),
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

  /** What `count` entries break of a list field's `minValues`/`maxValues` (`entryLimitBroken`); an empty list passes. */
  public static entryErrors(count: number, limits: EntryLimits): ValidationErrors | null {
    const broken = entryLimitBroken(count, limits);
    if (!broken) return null;
    return broken === 'min' ? { minEntries: { min: limits.min, actual: count } } : { maxEntries: { max: limits.max, actual: count } };
  }

  /** `entryErrors` of a control that holds the list itself (OPTIONS); `countOf` says how many of its entries count. */
  public static entries(limits: EntryLimits, countOf: (value: unknown) => number): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => ContentValidator.entryErrors(countOf(control.value), limits);
  }

  /** A DATE or DATETIME field's `minDate`/`maxDate` (`dateLimitBroken`); an empty value passes. */
  public static dateLimits({ minDate, maxDate }: SchemaFieldDateLimits): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      const broken = dateLimitBroken(control.value, { minDate, maxDate });
      if (!broken) return null;
      return broken === 'min' ? { minDate: { min: minDate } } : { maxDate: { max: maxDate } };
    };
  }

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
