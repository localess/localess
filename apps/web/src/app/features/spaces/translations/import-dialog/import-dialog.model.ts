import { Locale, PlaceholderDifference } from '@localess/shared';

export interface ImportDialogContext {
  spaceId: string;
  locales: Locale[];
}

/** One key of the file, as the review lists it. */
export interface ImportRow {
  key: string;
  /** The text the locale has now, when the file has another one. */
  current?: string;
  value: string;
  /** Other placeholders than the original has. */
  placeholders?: PlaceholderDifference;
}
