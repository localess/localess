import { Locale } from '@localess/shared';

export interface ImportDialogContext {
  locales: Locale[];
}

/** A key-value JSON file, and the locale its values go into. */
export interface ImportDialogResult {
  file: File;
  locale: string;
}
