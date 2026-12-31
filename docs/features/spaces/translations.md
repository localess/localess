# Spaces — Translations Module

> Parent: [Spaces Overview](overview.md) · Related: [Publish Flow](../../publish-flow.md) ·
> [Concepts — Translation](../../concepts.md)

## Purpose

Manage all localisation keys for a space. Supports creating, editing, and publishing translations across multiple locales. Includes
AI-powered translation, import and export of one locale as flat or nested JSON, and tree or list view.

## Route

```
/features/spaces/:spaceId/translations    [ANY_ROLE]
```

## Key Files

```
apps/web/src/app/features/spaces/translations/
  translations.component.ts/html/scss    ← main list/tree view
  add-dialog/                            ← create new translation key
  edit-dialog/                           ← edit key metadata
  edit-id-dialog/                        ← rename a key's ID
  export-dialog/                         ← one locale as flat or nested JSON (a direct download)
  import-dialog/                         ← a flat or nested .json into one locale: shows the changes, then saves
  shared/components/
    translation-string-view/ translation-string-edit/  ← value view and editor (translations are plain text)
    translation-detail/                  ← per-key detail panel, locale editing, keyboard navigation
    translation-list/                    ← flat/tree list rendering (renders `<ll-tree>`)
    translation-filter/                  ← search/filter bar
    translation-status/                  ← visual status badge
    translation-info/                    ← info panel: key, status, labels, dates, actions
  shared/models/                         ← the paged list, the key tree, the status

packages/shared/src/models/
  translation.model.ts                   ← Translation, the key rule and value limit, etc.

apps/web/src/app/shared/components/
  translate-locale-dialog/               ← shared/global dialog, also used by Contents (bulk AI-translate to a target locale)
```

## TranslationsComponent

The main component is one of the most complex in the app. It renders a hierarchical tree (or flat list) of translation keys across all
locales of the selected space.

**Injected services:** `TranslationService`, `TranslateLocaleService`, `SpaceTokenService`, `TranslateService`, `NotificationService`, `HlmDialogService`, `LocalSettingsStore`, `SpaceStore`

**Key behaviour:**

- A running Translate Locale is shown in the app header, to the user who runs it only ([Translate Locale](#translate-locale)).

- Keys come from the server, never all at once (see [Pagination](../../server/pagination.md#translations-a-paged-list-and-a-tree-read-by-level)): the **list** view loads as you scroll (`TranslationPages`: the first 50 keys, then 50 more each time the end marker of the virtual list comes into view, `llInView`; no paginator, a count line under the list) and starts at the top on a new filter; the **tree** view reads one level at a time (`TranslationTree`, `GET …/translations/nodes`), its "Load more" row loading by itself when scrolled into view, opening every group of a filter with at most 200 matches. After a `translations` change event both read again what they show, in place
- `ngOnInit()` — loads the labels for the filter (`findLabels`); the selected translation is read by id (`findOne`, live), so an edit elsewhere shows at once
- Selection — whenever nothing is selected (at the start, after the selected key is deleted), the first key the view *shows* is: the list's first row, or the tree's first key at its top level or in an open group (with every group closed the editor says "Select a translation in the tree."). A new filter keeps the selected key in the editor; when it doesn't match the filter (asked of the server: `?key=` and the filter, one row) the editor says "Not in the current filter". The tree highlights the selected key whichever view selected it. A key that is also a group (`home` next to `home.title`): its name opens the key and the group, its arrow only opens and closes the group
- Search — runs on Enter or the Search button inside the box, not while typing; the box is marked (amber) and the button is primary while its text is not searched yet; emptying the box shows every key again
- Add and rename dialogs ask the server whether a key is taken (`isKeyTaken`: `?key=` in any letter case), so they work in a space of any size
- Inline editing — clicking a row opens `TranslationDetailComponent` (see below) for the key
- `publish()` — publishes all translations (`POST /api/app/spaces/:s/translations/publish`), which writes one published `translation_snapshots` row per locale (see [Publish Flow](../../publish-flow.md))
- `openImportDialog()` — developers and up: a `.json` into one locale, shown before it is saved ([Import](#import-and-export-one-locale))
- `openExportDialog()` — developers and up: asks the locale and the format, then downloads the draft values at once (`TranslationService.exportLocaleUrl()`, [Export](#import-and-export-one-locale))
- `openTranslateLocaleDialog()` — opens the shared `TranslateLocaleDialogComponent` in `save` mode (it says the values are saved in the space right away, step by step, and the tab has to stay open, the button reads **Translate and Save**, and ticking Overwrite warns that it cannot be undone; source preselected as the space default locale, target as the locale the list shows), then `TranslateLocaleService.start()`; the menu item is disabled while one runs ([Translate Locale](#translate-locale))
- Layout toggle: **list** (flat) ↔ **tree** (hierarchical), persisted in `LocalSettingsStore.translationLayout`

The page fills the window below the header; its columns follow the width the page has (container queries): list,
editor and the info panel when wide; list beside the editor when medium; list over the editor when narrow. The info
panel (`TranslationInfoComponent`, `shared/components/translation-info/`: key, status, description, labels, dates,
and Edit Key / Edit / Delete) shows only when wide; narrower, the editor's **Details** button opens it in a sheet
from the right. An action of the sheet runs once the sheet has closed, and every declared sheet has an `id` of its
own: Spartan numbers declared and opened dialogs with two counters that both make `brn-dialog-N`, so a sheet and a
dialog opened from it can collide.

`TranslationDetailComponent` (`shared/components/translation-detail/`) owns per-key editing. Under the value it warns when the text's
placeholders are not those of the original, the text in the space's default locale (`placeholderDifference`, by the rule of
[Import](#import-and-export-one-locale)); Save works all the same. It injects `PlatformService`, `LocaleService`,
`TranslateService`, `TranslationService`, `NotificationService`, `HlmDialogService`, handles keyboard shortcuts via a `(window:keydown)` host listener
(`captureKeyboard()`), and runs AI-assisted translation in `translate()`, which goes through `TranslateService.translate()` → `POST /api/app/spaces/:spaceId/translate`
(the provider — DeepL, Google Cloud Translation, or a development stub — is chosen server-side: the integrations connected in the environment or in [Admin → Settings](../admin/settings.md)). It also opens the per-key dialogs: `openEditDialog()`, `openEditIdDialog()` and
`openDeleteDialog()` (`EditDialogComponent`, `EditIdDialogComponent`, `ConfirmationDialogComponent`).

**Only the translate button is gated by provider support here**, not the two selects. Those selects also choose which locale is displayed
and hand-edited, so every locale of the space stays selectable — a locale Google cannot translate is still one an author writes by hand.
`isLocaleTranslatable(source, target)` disables the button when the pair is identical or when either end is unsupported in its own direction
(`canTranslateFrom()` / `canTranslateTo()` → `LocaleService.isLocaleTranslatableFrom()` / `isLocaleTranslatableTo()`), and
`translateTooltip()` says which of the three it is rather than leaving a dead button unexplained.

The directions are asked separately because Google models them separately. `TranslateLocaleDialogComponent` and the content-side per-field
menus disable their locale options too — those pick nothing but the translation — and the Locales settings table reports both directions per
locale, see [Space Settings → Translation support](settings.md#translation-support).

## Keys and values

A translation is plain text: one string per locale (the former `PLURAL` and `ARRAY` types, which had no editor and no
users, are gone; the Firebase import keeps such a value as the text it was stored as).

- **Key rule** (`TRANSLATION_KEY_PATTERN`, `isTranslationKey` in `@localess/shared`): a letter first, then letters,
  digits, `-`, `_` or `.`, ending in a letter or digit, 2 to 150 characters. The add and rename dialogs use it, and
  the server checks it wherever a key is created or renamed: the App API (400), the Management API's
  `translations/:locale/create` (400 naming the keys) and the import (listed in its dialog, 400 naming the keys, nothing written). Existing keys are updated
  whatever their form, so keys imported from Firebase keep working.
- **Value limit** (`TRANSLATION_VALUE_MAX_LENGTH`): 10,000 characters per locale, on every write (App API, CLI push,
  the import file) and in the editor.

## Import and Export: one locale

More → **Import** and **Export** (developers and up). One locale at a time, as JSON in one of two shapes
(`TranslationFileFormat`, `packages/shared/src/models/translation-file.ts`), the draft values both ways:

| Format | Shape |
|---|---|
| `flat` (the default) | `{ "nav.home": "Home" }` |
| `nested` | `{ "nav": { "home": "Home" } }`, a level per dot of the key |

**Export** is a plain download, `GET /api/app/spaces/:s/translations/export/:locale?format=flat|nested&missing=true|false`.
The dialog reads the locale once (`TranslationService.exportLocale`) and says how many keys have a text in it. The others are **included with an
empty text** unless the box is unticked (`missing=true`; without the parameter they are left out): a translator sees what to
fill in, and an import leaves out what is still empty. A key that is also the start of another (`nav` next to `nav.home`) can be a text or a
group in a nested file, not both: the dialog names the keys a nested file leaves out before it is downloaded; Flat has every key.

**Import** reads the file in the browser (`readTranslationFile`), flat, nested or mixed, and saves nothing until
**Import** is clicked:

1. The file, chosen or dropped anywhere on the dialog (a second one replaces it), and its locale, preselected from the
   file name (`de.json`, `my-space-de.json` → German; one already chosen stays). Without a locale the dialog asks for it.
2. `POST …/translations/import/check` (`{ locale, values }`) answers what would change (`TranslationImportCheckResult`).
   The dialog lists it in the tabs **Changed** (the old value struck through), **New text** (the key exists, without a
   text in this locale), **New key** (the import creates it: a typo in a key shows here) and **Unchanged**.
3. **Replace existing values** (on by default): off, only values the locale doesn't have yet are imported, and Changed
   strikes through the file's text instead.
4. `POST …/translations/import` (`{ locale, values, replace }`) saves in one transaction, all or nothing, and answers
   `TranslationImportResult` (`added`, `replaced`). It decides per row on the values at that moment, so an edit made
   since the review is not lost with Replace off. The values are drafts: the message says to publish them. One `translation.changed` webhook, if anything was written.

- **Placeholders** (shown by `ll-placeholder-difference` here, in the editor and after Translate Locale; `comparePlaceholders`, `packages/shared/src/models/translation-placeholders.ts`): a changed or new text with
  other ones than the original is named in the check (`placeholders`), and the dialog warns and lists it first; it never stops the
  import. The original is the text in the space's default locale, or the one replaced when that locale is imported; without one, and for a new key,
  nothing is compared. One rule: the names in curly braces, `{name}` or `{{name}}`, as website libraries (next-intl, Vue I18n, i18next,
  ngx-translate) fill them in. Of `{count, plural, …}` only `count` counts; `%s` is not read.
- Missing keys are added; nothing is ever deleted. An empty text in the file is left out, with a note: it never clears a value.
- What is wrong in the file (a key that breaks the rule, a value that is no text or longer than 10,000 characters, a key both flat and nested) is
  listed, all of it, and nothing can be imported until a corrected file is chosen.
- **At most 5 MB** (`REQUEST_MAX_BYTES`, the size of any request). A larger one goes through the CLI (`localess translation push`) or in
  several files. At most 100,000 keys too (`REQUEST_MAX_VALUES`): more goes in several files.
- An import can't be undone in the app, and there is no history of imports. Export the locale first to keep its values.

## Translate Locale

More → **Translate Locale** (editors and up) machine-translates every key from one locale into another: only the keys
without a value in the target, or all with **Overwrite existing translations**. Nothing runs on the
server between requests: **the browser asks for one small step after the other** until none is left.

**A step** is `POST /api/app/spaces/:s/translations/translate` (`CONTENT_WRITERS`; `{ sourceLocale, targetLocale,
overwrite, after? }`, `zTranslationTranslate`). The server picks the next keys by id (`after` is the last one of the step
before), at most 50 (`TRANSLATE_STEP_SIZE`) and no more text than one provider request takes (`TRANSLATE_REQUEST_LENGTH`,
27,000 characters), translates and **saves** them, and answers `TranslationTranslateResult`: `translated`, `failed`
(`key` and `reason`), `processed`, `remaining`, and `next`, the `after` of the next step (absent at the end). Without
overwrite, a value written by someone else meanwhile is kept. A locale the space does not have is a 400, as is one into itself, no provider a
412, a provider that can't be used (key, quota, a language it does not know) a 424.

**The run** is `TranslateLocaleService` (`core/services/translate-locale.service.ts`), one per tab:

- It goes on while the user opens other pages of the app; `ll-translate-locale-progress` in the header shows it on every
  page ("Translating 1,200 / 9,980"), with **Cancel** in its popover, and the browser tab's title and icon show it too
  (`TabActivityService`). Other users see the values appear, but not that it runs.
- **Cancel** ends it after the step under way, and says how many keys are saved.
- Closing or reloading the tab ends it (the browser asks first), and so does signing out.
- A step that can't reach the server (no connection, 502, 503, 504) is sent again after 2, 4 and 8 seconds
  (`retryInterrupted`). Any other error ends the run with its reason, and so do three steps in a row in which nothing
  could be translated.
- A key the provider refuses does not stop it: the header keeps the list of those keys with the reason until **Dismiss**.
- A text saved with other placeholders than the original (the text in the space's default locale) is in the step's answer
  (`placeholders`), and the header lists it with what changed ("2 to check") until **Dismiss**. Into the default locale,
  and without an original, nothing is compared.
- A key in either list is a link, `…/translations?key=home.title&locale=de`: it opens the key in the editor with that target
  locale (`openKey()`), from any page. The parameters leave the URL at once.

**Whatever ends it, the keys translated so far stay.** Run it again and it does the rest; with Overwrite it starts from the
first key again (a cancelled one leaves new and old values side by side). The webhook `translation.changed` is sent once
for the whole run, about ten seconds after its last step (`WebhookDispatcher.dispatchLater`).

## Dialogs

| Dialog                           | Purpose                                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AddDialogComponent`             | Create a new translation key (Key, value, labels, description, optional client-side auto-translate to other locales)                                                  |
| `EditDialogComponent`            | Edit key metadata (labels: 2–50 characters without spaces, up to 100; description: up to 250; as the server)                                                                                                                               |
| `EditIdDialogComponent`          | Rename a translation key (`PUT …/:id/key`, addressed by the UUID `id`)                                                                                                 |
| `ExportDialogComponent`          | Pick a locale and Flat or Nested → download it as JSON |
| `ImportDialogComponent`          | Pick a flat or nested `.json` and its locale → review what changes → import |
| `TranslateLocaleDialogComponent` | Bulk AI-translate to a target locale — shared/global component (`apps/web/src/app/shared/components/translate-locale-dialog/`), also used by Contents' `EditDocumentComponent` |
| `ConfirmationDialogComponent`    | Delete confirmation                                                                                                                                                   |

## Services Used

| Service               | Purpose                                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `TranslationService`  | CRUD + publish + import (`checkImport`, `import`) and the export URL via `/api/app/spaces/:s/translations` (reads are live)                 |
| `TranslateLocaleService` | Runs Translate Locale from this tab, step by step                                                                   |
| `SpaceTokenService`   | Retrieve API token for CDN preview links (`temporaryToken()`: a new one for each link, for an hour; the More menu's Draft / Published JSON items: editors and up) |
| `TranslateService`    | AI translation via `POST /api/app/spaces/:spaceId/translate` (`translate()` single, `translateBatch()` batch)            |
| `NotificationService` | Toast feedback                                                                                           |
| `LocaleService`       | Load space locales (used by `TranslationDetailComponent`, not the main component)                        |
| `PlatformService`     | Platform detection for keyboard shortcuts (used by `TranslationDetailComponent`, not the main component) |

## Draft Generation

There is no separate draft publish. Draft translations (`?version=draft` on the public API) are draft `translation_snapshots`
built from the `translations` table on the first draft request after a change: every translation write drops them and emits
a change event in the same transaction (see [Publish Flow](../../publish-flow.md#translation-drafts)).

## Values only for the space's locales

The server writes translation values only for the space's locales (`Not in space locales: …`, 400): creating a key with a
`locales` map, `PUT …/translations/:translationId/locales/:localeId` with a value, and Translate Locale (source and target). Removing a value
(an empty string) is allowed for any locale, so values left behind by a removed locale can be cleared. v1 push already refused
other locales. The import refuses a locale the space does not have too.

## Auto-Translate on Create

`AddDialogComponent` has an "auto-translate" switch (**Translate other locales**). Rather than a server-side hook on create,
`TranslationsComponent.openAddDialog()` resolves every locale value client-side **before** writing anything:

1. If auto-translate is checked, it calls the generic `POST /api/app/spaces/:spaceId/translate` endpoint (`TranslateService.translate()`, also used for
   single-cell AI translation) in parallel (`forkJoin`) for each of `space.locales` other than the default locale.
2. All resulting values (default + translated locales) are merged into a single `locales` map.
3. `TranslationService.create()` sends **one** `POST /api/app/spaces/:s/translations` with the full `locales` map already populated — no follow-up per-locale
   writes.

Per-locale translation failures are caught and logged so one bad translation doesn't block the others or the create itself; that locale is
simply left untranslated.
