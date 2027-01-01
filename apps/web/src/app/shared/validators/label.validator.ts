import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { LABEL_MAX_LENGTH, LABEL_MIN_LENGTH, MAX_LABELS } from '@localess/shared';

/**
 * Labels (translations, schemas): checked one by one as they are entered, since the form holds the whole list.
 * The limits are the server's (`zLabel`).
 */
export class LabelValidator {
  /**
   * The whole list: at most as many as the server takes, each as `error` asks. A label stored before the limits were the
   * same everywhere is named, so it can be removed.
   */
  static readonly LIST: ValidatorFn[] = [Validators.maxLength(MAX_LABELS), LabelValidator.stored];

  private static stored(control: AbstractControl): ValidationErrors | null {
    const labels = (control.value ?? []) as string[];
    const refused = labels.find(label => LabelValidator.error(label, []));
    return refused === undefined ? null : { label: { label: refused, message: LabelValidator.error(refused, []) } };
  }

  /** Why `label` can not be added to `labels`, or undefined when it can. */
  static error(label: string, labels: readonly string[]): string | undefined {
    if (/\s/.test(label)) return 'A label can not contain spaces.';
    if (label.length < LABEL_MIN_LENGTH) return `A label needs at least ${LABEL_MIN_LENGTH} characters.`;
    if (label.length > LABEL_MAX_LENGTH) return `A label can have at most ${LABEL_MAX_LENGTH} characters.`;
    if (labels.includes(label)) return `'${label}' is already added.`;
    return undefined;
  }
}
