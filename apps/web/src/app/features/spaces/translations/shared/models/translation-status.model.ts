// UI-only translation filters; the translation model itself is in @localess/shared.

export enum TranslationStatus {
  TRANSLATED = 'translation_translated',
  PARTIALLY_TRANSLATED = 'translation_partially_translated',
  UNTRANSLATED = 'translation_untranslated',
}

/** How a status is named in the UI: the filter, the status icon's tooltip and the detail panel. */
export const TRANSLATION_STATUS_LABELS: Record<TranslationStatus, string> = {
  [TranslationStatus.TRANSLATED]: 'Translated',
  [TranslationStatus.PARTIALLY_TRANSLATED]: 'Partially Translated',
  [TranslationStatus.UNTRANSLATED]: 'Untranslated',
};

export function isTranslationStatus(value: string): value is TranslationStatus {
  return Object.values(TranslationStatus).includes(value as TranslationStatus);
}

export enum LocaleStatus {
  TRANSLATED = 'locale_translated',
  UNTRANSLATED = 'locale_untranslated',
}

export function isLocaleStatus(value: string): value is LocaleStatus {
  return Object.values(LocaleStatus).includes(value as LocaleStatus);
}
