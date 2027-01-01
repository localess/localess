import { z } from 'zod';

import { zBoolean, zDescription, zLabel } from './common.zod.js';
import { zMultiValue, zPageable, zSearch } from './page.zod.js';
import { MAX_LABELS } from './text-limit.model.js';
import {
  isTranslationKey,
  LOCALE_STATUSES,
  TRANSLATION_SORT_FIELDS,
  TRANSLATION_STATUSES,
  TRANSLATION_VALUE_MAX_LENGTH,
} from './translation.model.js';
import { TRANSLATION_FILE_FORMATS } from './translation-file.js';

/** A key a translation is created with or renamed to (`isTranslationKey`). */
export const zTranslationKey = z.string().refine(isTranslationKey, {
  message: 'Must start with a letter, end with a letter or digit, and use only letters, digits, -, _ and . (at most 150)',
});

export const zTranslationValue = z.string().max(TRANSLATION_VALUE_MAX_LENGTH);

// The keys of files and pushes may name existing translations, so the key rule is checked only for the ones created.
// Pushes stay tolerant (not strict): a CLI of another version may send a field this one doesn't know.

// The Management API's translation actions: explicit keys, one operation each. A value is never empty: an empty one would
// be stored, then left out of the stored-values read, so the CLI would try to fill it again on every run.

const zTranslationActionValues = z.record(z.string(), zTranslationValue.min(1));

/** `POST /api/management/v1/spaces/:spaceId/translations/:locale/create`: new keys, with this locale's value. */
export const zTranslationValuesCreate = z.object({ values: zTranslationActionValues });
export type TranslationValuesCreate = z.infer<typeof zTranslationValuesCreate>;

/** `POST /api/management/v1/spaces/:spaceId/translations/:locale/update`: this locale's value of existing keys. */
export const zTranslationValuesUpdate = z.object({ values: zTranslationActionValues });
export type TranslationValuesUpdate = z.infer<typeof zTranslationValuesUpdate>;

/** `POST /api/management/v1/spaces/:spaceId/translations/delete`: whole keys, in every locale, whatever their form. */
export const zTranslationKeysDelete = z.object({ keys: z.array(z.string().min(1)).min(1) });
export type TranslationKeysDelete = z.infer<typeof zTranslationKeysDelete>;

// App API requests: strict, an unknown field is a 400.

/** A translation's labels. */
const zLabels = z.array(zLabel).max(MAX_LABELS);

/** `POST /api/app/spaces/:spaceId/translations`. */
export const zTranslationCreate = z.strictObject({
  key: zTranslationKey,
  locales: z.record(z.string(), zTranslationValue),
  labels: zLabels.optional(),
  description: zDescription.optional(),
});
export type TranslationCreate = z.infer<typeof zTranslationCreate>;

/** `PATCH …/translations/:id`: labels and description. */
export const zTranslationUpdate = z.strictObject({ labels: zLabels.optional(), description: zDescription.optional() });
export type TranslationUpdate = z.infer<typeof zTranslationUpdate>;

/** `PUT …/translations/:id/locales/:locale`. */
export const zTranslationLocaleUpdate = z.strictObject({ value: zTranslationValue });
export type TranslationLocaleUpdate = z.infer<typeof zTranslationLocaleUpdate>;

/**
 * `POST …/translations/translate`: one step of Translate Locale, over the next `TRANSLATE_STEP_SIZE` keys. `after` is the
 * `next` of the step before; without it, the first step.
 */
export const zTranslationTranslate = z
  .strictObject({
    sourceLocale: z.string().min(1).max(64),
    targetLocale: z.string().min(1).max(64),
    overwrite: z.boolean().default(false),
    after: z.uuid().optional(),
  })
  // With `overwrite` it would replace the texts it translates from.
  .refine(it => it.sourceLocale !== it.targetLocale, { path: ['targetLocale'], message: 'Choose another locale than the source' });
export type TranslationTranslate = z.infer<typeof zTranslationTranslate>;

/**
 * `GET …/translations/export/:locale`: `?format=flat` (the default) or `nested` (`nestTranslations`); `missing=true`: also the
 * keys without a text in the locale, with an empty one (an import leaves those out).
 */
export const zTranslationExportQuery = z.object({
  format: z.enum(TRANSLATION_FILE_FORMATS).default('flat'),
  missing: zBoolean.default(false),
});
export type TranslationExportQuery = z.infer<typeof zTranslationExportQuery>;

/** `POST …/translations/import/check`: one locale's texts by key (`readTranslationFile`), compared with the space. */
export const zTranslationImportCheck = z.strictObject({ locale: z.string().min(1).max(64), values: zTranslationActionValues });
export type TranslationImportCheck = z.infer<typeof zTranslationImportCheck>;

/** `POST …/translations/import`: the same, saved. `replace`: also where the locale has another text; else only where it has none. */
export const zTranslationImport = zTranslationImportCheck.extend({ replace: z.boolean() });
export type TranslationImport = z.infer<typeof zTranslationImport>;

/** `PUT …/translations/:id/key`. */
export const zTranslationRename = z.strictObject({ key: zTranslationKey });
export type TranslationRename = z.infer<typeof zTranslationRename>;

/**
 * What both views of the Translations page filter by, the same on the list and the tree: `search` (the key, or the value
 * in `locale`; case-insensitive contains), `key` (this key in any letter case: the add and rename dialogs' check), `label` (repeated:
 * any of them), `status` (repeated: across the space's locales) and `localeStatus` (in `locale`).
 */
const zTranslationFilter = {
  search: zSearch,
  key: z.string().max(150).optional(),
  locale: z.string().min(1).max(64).optional(),
  label: z
    .union([z.string().max(200), z.array(z.string().max(200)).max(100)])
    .transform(it => (Array.isArray(it) ? it : [it]))
    .optional(),
  status: zMultiValue(TRANSLATION_STATUSES).optional(),
  localeStatus: zMultiValue(LOCALE_STATUSES).optional(),
};

/** `GET …/translations`: one page of the list, by key unless sorted otherwise. */
export const zTranslationPageable = zPageable(TRANSLATION_SORT_FIELDS, 'key').extend(zTranslationFilter);
export type TranslationPageable = z.infer<typeof zTranslationPageable>;

/** `GET …/translations/nodes`: one page of one level of the tree, below `parent` (none: the top level), by name. */
export const zTranslationNodePageable = zPageable(['name'] as const, 'name').extend({
  ...zTranslationFilter,
  parent: z.string().min(1).max(150).optional(),
});
export type TranslationNodePageable = z.infer<typeof zTranslationNodePageable>;
