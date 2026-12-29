import { Locale } from '@localess/shared';

export interface ExportDialogContext {
  locales: Locale[];
}

/** The locale to export as key-value JSON. */
export interface ExportDialogResult {
  locale: string;
}
