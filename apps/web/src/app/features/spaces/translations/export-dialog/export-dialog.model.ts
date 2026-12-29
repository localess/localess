import { Locale, TranslationFileFormat } from '@localess/shared';

export interface ExportDialogContext {
  spaceId: string;
  locales: Locale[];
}

/** The locale to export as JSON, and the shape of the file. */
export interface ExportDialogResult {
  locale: string;
  format: TranslationFileFormat;
}
