# Spaces — Schemas Module

> Parent: [Spaces Overview](overview.md) · Related: [Contents](contents.md) · [Concepts — Schema](../../concepts.md) · [Filter Toolbar](../../components/filter-toolbar.md) · [Table](../../components/table.md)

## Purpose

Define and manage content type schemas that structure `ContentDocument` data. Schemas consist of typed fields and can be composed — a `root` schema embeds `node` schemas. `enum` schemas define fixed option sets used in dropdown fields.

## Routes

```
/features/spaces/:spaceId/schemas              [DEVELOPERS] → SchemasComponent
/features/spaces/:spaceId/schemas/comp/:schemaId             → EditCompComponent
  (canDeactivate: isFormDirtyGuard)
/features/spaces/:spaceId/schemas/enum/:schemaId             → EditEnumComponent
  (canDeactivate: isFormDirtyGuard)
```

The section is for developers and up, so nothing in it has a read-only form. `GET …/schemas` is for every role: the document
editor and the Contents list are built from the schemas.

## Key Files

```
apps/web/src/app/features/spaces/schemas/
  schemas.component.ts/html/scss     ← schema list
  edit-comp/                         ← component/root schema field editor (routed)
  edit-enum/                         ← enum values editor (routed)
  add-dialog/                        ← create new schema
  edit-id-dialog/                    ← rename schema ID (its `name`)
  in-use-dialog/                     ← why a schema in use can't be deleted, with Mark as Deprecated
  loss-dialog/                       ← asks before a save that takes content off the website (`LossQuestionService`), used by both editors
  shared/
    edit-field/                      ← EditFieldComponent (`ll-schema-field-edit`), one field of a root/node schema, used by edit-comp
    edit-value/                      ← EditValueComponent (`ll-schema-value-edit`), one enum value, used by edit-enum
    edit-deprecation/                ← EditDeprecationComponent (`ll-schema-edit-deprecation`), the Deprecated box of a schema, a field and a value
    deprecation.ts                   ← what a deprecated one still waits for, as its badges say it
    schema-usage.component.ts        ← SchemaUsageComponent (`ll-schema-usage`), what uses a schema, in the Delete and Edit ID dialogs
```

## SchemasComponent

Displays all schemas in an `ll-table` (see [Table](../../components/table.md)), filterable by **labels** (multi-select) and free-text search via an `<ll-filter-toolbar>` (see [Filter Toolbar](../../components/filter-toolbar.md)) — no page-owned `FormGroup` or hand-written predicate anymore.

**Injected services:** `SchemaService`, `HlmDialogService`, `NotificationService`, `Router`, `Injector`, `SpaceStore`

**Key behaviour:**

- `schemas` — every schema of the space from `SpaceStore.schemas()` (live; the store loads them for the editors anyway), sorted; `isLoading` until the store has them (`schemasLoaded`). Not paged on the server: see [Pagination](../../server/pagination.md#not-paged-and-why)
- `labelOptions` / `filters` — computed `FilterOption[]`/`FilterDef[]` fed to `<ll-filter-toolbar [filters]="filters()">`
- `onFilterChange(value)` — receives the toolbar's `FilterToolbarValue` (search on Enter or the Search button), updates `selectedLabels` (used to highlight matched label badges in the table) and `dataSource.filter`
- `dataSource.filterPredicate` — set once in `ngOnInit` via `FilterPredicateUtils.create()` (search across name/displayName/description + array-overlap on `labels`)
- `onRowSelect(schema)` — navigates to `edit-comp` or `edit-enum` based on schema type
- `openAddDialog()` — create a new schema (pick type: Root / Node / Enum)
- **A schema in use, by a field of another schema, by documents, or a node whose blocks sit in documents, can be neither renamed nor deleted**: **Edit ID** and **Delete** in the row menu say where it is used and offer Mark as Deprecated (below). The server refuses with a 409, and checks again under the row's lock
- `deprecatedLeft` — what each deprecated schema still waits for before it can be deleted (`SchemaService.findDeprecations`, read again when the schemas change; not asked without one), as badges under its name: "7 documents left", "Allowed in 2 fields", "Used by 1 field" (an enum), or "Not used any more, can be deleted"
- `openEditIdDialog(event, schema)` — takes the row-action `MouseEvent` (default prevented, propagation stopped so the row click doesn't fire); rename schema ID: changes the schema's `name` (shown as its ID), addressed by its UUID `id`. Before opening the dialog it reads `GET …/schemas/:schemaId/usage` (`{ fields, contents, blocks }`, see [Schemas](../../roadmap/database-structure.md#schemas)); while the schema is in use the dialog lists where (`ll-schema-usage`), Save stays disabled, and **Mark as Deprecated** marks it instead; for another ID, a new schema is made first. A failed read opens the dialog without it; the server refuses a rename of a schema in use with a 409, whose message the error toast shows
- `openDeleteDialog(event, schema)` — same `MouseEvent` handling; reads the usage first: in use → `InUseDialogComponent`, which lists where and offers **Mark as Deprecated** (`SchemaService.deprecate()`: the schema as it is stored, with the mark; the message is added in its Settings); unused → the usual destructive confirmation. A 409 from the server shows its message in the error toast. `blocks` are the documents whose draft holds a block of a node where the editor shows it, so each one can be removed there ([how they are counted](../../roadmap/schema-usage-in-blocks.md))

## EditCompComponent (routed)

Full field editor for `root` and `node` schemas. Fields can be added, reordered, and configured. Protected by `isFormDirtyGuard`. Field names are unique (the new-field and name inputs refuse a taken one); the Preview Field select offers the fields of a previewable kind (`SCHEMA_PREVIEW_FIELD_KINDS`), and removing that field clears it; block pickers list node schemas, option sources enum schemas. The server checks the same rules on save (see [Schemas](../../roadmap/database-structure.md#schemas)) and a refusal (400/409) shows its reason in the error toast.

**A save that takes content off the website asks first**, of a component and of an enum alike. `LossQuestionService.confirm`
sends the new fields, or the enum's values, to `POST …/schemas/:schemaId/losses` (`SchemaService.findLosses`, changes nothing).
When documents hold content the change leaves out, `LossDialogComponent` lists it ("Banner, in the field Body", "Deleted or changed
option Red (red)"), with how many documents and the first five; values that stay but no longer fit their field's new kind, and old
translations that come back when a field is translatable again, are listed apart. **Mark as Deprecated**, the main button when a field or a value goes that never was deprecated, puts it back where it was, marked, and saves the rest (`keepDeprecated()`); for a field with a new kind the dialog advises to keep it and add a new one. **Cancel** keeps the unsaved change, **Save Anyway** saves with what was accepted (`acceptedLosses`): the server refuses (409)
when documents lose anything else by then. When the count fails, a loss the editor sees itself is still asked about, uncounted.
The rules: [roadmap](../../roadmap/schema-usage-in-blocks.md#part-2-nothing-leaves-the-site-unasked-done).

**A schema, a field or an enum's value on its way out is marked Deprecated**, with a message, while its content is moved elsewhere
(`EditDeprecationComponent`: at the end of the Edit Field and Edit Value panels, apart from the other rules; for the schema
itself at the end of its Settings tab). The website still gets everything; nothing new is made of it. What that means for
[a field](../../roadmap/schema-usage-in-blocks.md#part-3-deprecated-fields-done) and for
[a schema, an enum or a value](../../roadmap/schema-usage-in-blocks.md#part-4-deprecated-schemas-enums-and-enum-values-done).

- A deprecated field's or value's row shows the badge and the documents left (`documentsLeft`, from `findDeprecations` when the
  schema is loaded or saved, not for an unsaved change), then "Not used any more, can be deleted".
- The editors' message is for whoever edits content; an enum's is for developers, the only ones who meet it.
- The Schema and Source pickers list a deprecated node or enum last, disabled, with its message; one that the field names already can be
  chosen again.
- While Deprecated is off its message is out of the form: neither sent nor checked. Turned on again before Save, the text is back
  (`linkDeprecation()`).

Both editors read their schema live (`SchemaService.findOne`) and the space's other schemas from `SpaceStore.schemas()` (what a block picker or an option source offers); a change elsewhere keeps unsaved edits. Save sends `SchemaUpdate` built from the form (only the settings: the server refuses other keys) and shows the schema the server answers, unless the form changed while it saved.

Supported field kinds:
`text`, `textarea`, `richtext`, `markdown`, `number`, `color`, `date`, `datetime`, `boolean`, `option`, `options`, `schema` (embed node), `schemas` (array of nodes), `link`, `reference`, `references`, `asset`, `assets`

Every field has a name (2 to 50 characters: a lower-case letter first, then letters, digits and `_`, a letter or digit
last; never holding `_i18n_`), a display name (up to 50, no spaces around it), a description (up to 250), `required`, `deprecated` and
`deprecatedDescription` (up to 250). The rest depends on
its kind (`packages/shared/src/models/schema.model.ts`):

| Setting | Kinds |
|---|---|
| `translatable` | every kind but `reference`, `references`, `schema` and `schemas` |
| `minLength`, `maxLength` | `text`, `textarea`, `richtext`, `markdown` |
| `minValue`, `maxValue` | `number` |
| `source` (an enum schema) | `option`, `options` |
| `minValues`, `maxValues` | `options`, `references`, `assets`, `schemas` |
| `minDate`, `maxDate` (**Earliest**, **Latest**) | `date`, `datetime` |
| `schemas` (the node schemas allowed) | `schema`, `schemas` |
| `path` (the folder to pick from) | `reference`, `references` |
| `fileType` | `asset`, `assets` |

**What says nothing is not stored**, so that a schema saved in the editor, pushed from code and pulled is the same, and `schema diff` shows
no change nobody made (`storedSettings()` and `storedField()`, `@localess/shared`; `toSchemaExport` of the SDK does the same). Left out are:

- a switch that is off (`required`, `translatable`, `deprecated`);
- an emptied text (`displayName`, `description`, `previewField`, `path`) or list of labels;
- `deprecatedDescription` of what is not deprecated;
- `fileType: 'any'`, which the form shows as Any File.

The save, the push, the export and the comparison all use it: what 5.3 or before stored (`required: false`) reads as none. The form's settings
of each kind are typed by the model (`SETTINGS_OF_KIND`), and a test keeps the model and the push's body the same. The round trip of every
kind is `apps/e2e/tests/schemas/round-trip.spec.ts`.

**A deprecated field is never required** (`DEPRECATED_REQUIRED`): the push and the App API refuse both together. In the form, turning
Deprecated on turns Required off and disables it, with the reason under it; turned off again before Save, the field is as required as it was
(`linkDeprecation()`). **Mark as Deprecated** in the question about a deleted field does the same. A required field that only
deprecated schemas or values could fill keeps Required, which does not apply until something else can (`isFieldRequired()`); the form says so.

A minimum is at most its maximum, and lengths and counts are whole numbers, not negative (`schemaFieldRangeProblems`).

- **Dates** are in the field's own format, `2026-05-05` for a `date` and `2026-05-05T18:00` for a `datetime`, and both limits are
  allowed values. They are fixed: there is no "today". A field whose kind changes between the two keeps its limits, in the
  other format.
- **Counts** say how many entries a list may have. A minimum does not make the field required: it is empty, or has at least that many.
  0 is no limit.
- What the editor does with them: [Contents](contents.md). The rules are in `packages/shared/src/field-limits.ts`, for the web app
  and the OpenAPI document (`minItems` only for a required field, as an emptied list is stored as `[]`; else the description says it).

Which kind has which setting is one table, `features/spaces/schemas/shared/field-settings.ts` (`hasSetting()`,
`applyKindSettings()`): the field's form, its inputs and its stored values follow it. A new setting goes there.

## EditEnumComponent (routed)

Editor for `enum` schemas. Each entry has a `name` (display) and a `value` (stored: up to 50 characters, a letter first, then letters, digits, `-` and `_`, a letter or digit last; each value once). Protected by `isFormDirtyGuard`.

## Dialogs

| Dialog | Purpose |
|--------|---------|
| `AddDialogComponent` | Pick type (Root / Node / Enum), enter ID and display name |
| `EditIdDialogComponent` | Rename schema ID |
| `InUseDialogComponent` | Why a schema in use can't be deleted; Mark as Deprecated |
| `ConfirmationDialogComponent` | Delete confirmation, when nothing uses it |

**The ID (a schema's `name`)** follows one rule wherever a schema is made: the dialogs (`SchemaValidator.ID`), the App
API create and rename and the push (Management API, `localess-js`) all check `zSchemaName`
(`@localess/shared`): a letter first, then letters, digits, `-`, `_` and `.`, a letter or digit last, 2 to 50
characters, and not a name whose type name starts with `Localess` (`RESERVED_SCHEMA_PREFIX`: `localess-hero` is refused,
`locales-switcher` is not). Localess gives that prefix to its own types, the OpenAPI spec's fixed components
(`LocalessContent`, `LocalessLinks`, …) and the types `localess type generate` declares, so a schema may be called
`content` or `assets`, and Localess can add a type without a clash. The dialogs suggest PascalCase from the display name (and **Normalize ID**), but take any name the
rule allows. Names stored before 5.0.0 are kept as they are; only a new name or a rename is checked. A stored schema
that has the name of a fixed component (`localessAssets`) is `LocalessAssets2` in the OpenAPI spec; a push
that has a reserved name is refused until the schema is renamed.

**One type name per schema.** A schema's type name is its name in PascalCase (`schemaTypeName`), which the CLI and the SDKs
name its type and component by. No two schemas of a space take one type name (`hero-banner` and `HeroBanner`), nor two that
differ only in case (`HeroCard` and `Herocard`: macOS and Windows take their component files for one). The dialogs say so
while typing (`SchemaValidator.typeNameFree`); the server checks it in the write, one write at a time per space,
so of two people who add clashing names at the same moment one is refused.

**In the OpenAPI spec**, a schema's component has its type name (`schemaTypeName`: `hero-banner` is `HeroBanner`,
`blog.post` is `BlogPost`), as `localess type generate` names its type. `_schema` keeps the name as written; the
discriminators map it to the component.

## Services Used

| Service | Purpose |
|---------|---------|
| `SchemaService` | `findAll` (every schema, for `SpaceStore`), `findOne` (live), `findUsage`, `findDeprecations` (what still uses the deprecated ones), `findLosses` (what new fields take off the website), `create`, `update` (a component's or an enum's settings: `SchemaUpdate`), `rename`, `deprecate` (marks a stored schema, the rest unchanged), `remove` |
| `NotificationService` | Toast feedback |

## Schemas as Code

To copy schemas to another space or install, or keep them in a repository, use the CLI: there is no zip export or import
([Import / Export](../../roadmap/import-export.md)). Schemas can be managed code-first with `@localess/schema` + `@localess/cli`:

- `localess schema pull` — generates TypeScript definition files from the space (`GET /api/management/v1/spaces/:spaceId/schemas`, management token in `Authorization: Bearer`).
- `localess schema push` — writes code-defined schemas back (`POST /api/management/v1/spaces/:spaceId/schemas`, management token in `Authorization: Bearer`): creates and updates; schemas left out of the code are kept, and `--delete-schemas-not-in-code` deletes the ones nothing uses: deprecated ones at once, any other after a yes (kept in a pipeline). One in use is never deleted, here or there ([the rule](../../roadmap/schema-usage-in-blocks.md#part-6-never-deleted-while-in-use-done)). When documents hold content the push takes off the website, it lists them and asks (`--accept-data-loss` pushes without asking, a pipeline without it stops). `--dry-run` is checked and printed by the CLI and writes nothing. A push that changed something refreshes open schema views (one `schemas` change event).

See [V1 API](../../v1-api.md) for the endpoint contract.
