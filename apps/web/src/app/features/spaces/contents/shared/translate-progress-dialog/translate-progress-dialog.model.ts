import { Signal } from '@angular/core';

export interface TranslateProgressDialogContext {
  /** Fields gone through. */
  done: Signal<number>;
  total: number;
  cancelled: Signal<boolean>;
  /** Stops after the step under way; the caller closes the dialog. */
  cancel: () => void;
}
