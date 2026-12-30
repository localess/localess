import type { Timestamp } from './timestamp.js';
import type { TranslationPlaceholderDifference } from './translation-placeholders.js';

/**
 * A translation key: a letter first, then letters, digits, `-`, `_` or `.`, ending in a letter or digit (the nested
 * JSON format splits keys on `.`). Checked where a key is created or renamed; keys imported from Firebase are kept as
 * they are.
 */
export const TRANSLATION_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_.-]*[a-zA-Z0-9]$/;
export const TRANSLATION_KEY_MAX_LENGTH = 150;
/** The longest value of one locale, on every write. */
export const TRANSLATION_VALUE_MAX_LENGTH = 10_000;

export function isTranslationKey(key: string): boolean {
  return key.length <= TRANSLATION_KEY_MAX_LENGTH && TRANSLATION_KEY_PATTERN.test(key);
}

export interface Translation {
  /** Row id (UUIDv7), used by the App API only. */
  id: string;
  /** The translation key, unique per space: what the public API, the SDK, the CLI and export files use. */
  key: string;
  /** Plain text per locale. */
  locales: Record<string, string>;
  labels?: string[];
  description?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// App API requests: translation.zod.ts

/** What the translation list sorts by: the key (the default), when created, when last changed. */
export const TRANSLATION_SORT_FIELDS = ['key', 'createdAt', 'updatedAt'] as const;
export type TranslationSortField = (typeof TRANSLATION_SORT_FIELDS)[number];

/** A key's status across the space's locales: a value in every one, in some, in none. */
export const TRANSLATION_STATUSES = ['translated', 'partially_translated', 'untranslated'] as const;
export type TranslationStatusFilter = (typeof TRANSLATION_STATUSES)[number];

/** A key's status in one locale (`?locale=`): a non-blank value, or none. */
export const LOCALE_STATUSES = ['translated', 'untranslated'] as const;
export type LocaleStatusFilter = (typeof LOCALE_STATUSES)[number];

/**
 * One node of the translation tree, which `.` in the keys makes (`home.hero.title` → home › hero › title). The tree has no
 * rows of its own: `GET …/translations/nodes?parent=` resolves one level of it, from the keys that match the filter.
 */
export interface TranslationNode {
  /** The segment: `title`. */
  name: string;
  /** The key up to and with this segment: `home.hero.title`. */
  path: string;
  /** The translation whose key is exactly `path`; a node can be a key and a group (`home` and `home.title`). */
  translation?: Translation;
  /** How many matching keys lie below; 0: no group, nothing to expand. */
  children: number;
}

/** The answer of every Management API translation action (`create`, `update`, `delete`). */
export interface TranslationActionResponse {
  /** e.g. "2 keys created", "No keys deleted". */
  message: string;
  /** The keys written, in the order sent. */
  keys: string[];
  /** The keys sent but not written (already there, unknown, unchanged, or changed concurrently), in the order sent. */
  skipped: string[];
}

/** What an import of a file would do to a locale (`POST …/translations/import/check`). Keys in no list have the text already. */
export interface TranslationImportCheckResult {
  /** Keys with another text in the locale, and that text; in the file's order. */
  changed: { key: string; value: string }[];
  /** Keys of the space without a text in the locale; in the file's order. */
  added: string[];
  /** Keys the space doesn't have: the import creates them; in the file's order. */
  created: string[];
  /**
   * Of `changed` and `added`, the texts with other placeholders than the original: the text in the space's default locale,
   * or the one replaced when that is the locale imported. A warning only.
   */
  placeholders: TranslationPlaceholderDifference[];
  /** Keys the space doesn't have and can't get: they break the key rule (`isTranslationKey`). An import is refused with them. */
  invalid: string[];
}

/** What an import wrote; `added` counts the texts of new keys too. */
export interface TranslationImportResult {
  added: number;
  replaced: number;
}
