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
  export-dialog/
  import-dialog/
  shared/
    edit-field/                      ← EditFieldComponent (`ll-schema-field-edit`), one field of a root/node schema, used by edit-comp
    edit-value/                      ← EditValueComponent (`ll-schema-value-edit`), one enum value, used by edit-enum
```

## SchemasComponent

Displays all schemas in an `ll-table` (see [Table](../../components/table.md)), filterable by **labels** (multi-select) and free-text search via an `<ll-filter-toolbar>` (see [Filter Toolbar](../../components/filter-toolbar.md)) — no page-owned `FormGroup` or hand-written predicate anymore.

**Injected services:** `SchemaService`, `TaskService`, `TaskNotifierService`, `HlmDialogService`, `NotificationService`, `Router`, `Injector`, `SpaceStore`

**Key behaviour:**

- The action bar starts with `ll-active-tasks` for Schema Import and Schema Export: while one is queued or running, everyone on the screen sees it, its progress and what it may overwrite (see [Tasks → Active tasks on a screen](tasks.md#active-tasks-on-a-screen)). Nothing is blocked.
- `schemas` — every schema of the space from `SpaceStore.schemas()` (live; the store loads them for the editors anyway), sorted; `isLoading` until the store has them (`schemasLoaded`). Not paged on the server: see [Pagination](../../server/pagination.md#not-paged-and-why)
- `labelOptions` / `filters` — computed `FilterOption[]`/`FilterDef[]` fed to `<ll-filter-toolbar [filters]="filters()">`
- `onFilterChange(value)` — receives the toolbar's `FilterToolbarValue` (search on Enter or the Search button), updates `selectedLabels` (used to highlight matched label badges in the table) and `dataSource.filter`
- `dataSource.filterPredicate` — set once in `ngOnInit` via `FilterPredicateUtils.create()` (search across name/displayName/description + array-overlap on `labels`)
- `onRowSelect(schema)` — navigates to `edit-comp` or `edit-enum` based on schema type
- `openAddDialog()` — create a new schema (pick type: Root / Node / Enum)
- `schemasInUse` — the schemas other schemas' fields use (a `schemas` list, an option `source`): their **Edit ID** and **Delete** are disabled, the row menu's tooltip naming those schemas ("Used by : …"). A schema only documents use keeps both items; the dialogs below then say where it is used. Either way **a schema in use, a root schema with documents included, can be neither renamed nor deleted**: the server refuses with a 409, and checks again under the row's lock
- `openEditIdDialog(event, schema)` — takes the row-action `MouseEvent` (default prevented, propagation stopped so the row click doesn't fire); rename schema ID: changes the schema's `name` (shown as its ID), addressed by its UUID `id`. Before opening the dialog it reads `GET …/schemas/:schemaId/usage` (`{ fields, contents }`, see [Schemas](../../roadmap/database-structure.md#schemas)); while the schema is in use the dialog lists where (`describeSchemaUsage`, `shared/schema-usage.ts`) and Save stays disabled. A failed read opens the dialog without it; the server refuses a rename of a schema in use with a 409, whose message the error toast shows
- `openDeleteDialog(event, schema)` — same `MouseEvent` handling; reads the usage first: in use → a `ConfirmationDialog` with `confirmable: false` (only Close) listing where; unused → the usual destructive confirmation. A 409 from the server shows its message in the error toast. The blocks of a node inside documents are not counted as usage ([roadmap](../../roadmap/schema-usage-in-blocks.md))
- `openExportDialog()` / `openImportDialog()` — developers only: create a `schema_export` / `schema_import` task, shown in the action bar (`ll-active-tasks`) while it runs, a toast when it ends ([Tasks](tasks.md)). The file is a `.localess.zip` of every schema by name, without database ids (relations between schemas are names, so they hold in any space); the import adds missing schemas and updates the others, checking the whole set first (all or nothing), and still reads an old `.lls.zip`

## EditCompComponent (routed)

Full field editor for `root` and `node` schemas. Fields can be added, reordered, and configured. Protected by `isFormDirtyGuard`. Field names are unique (the new-field and name inputs refuse a taken one); the Preview Field select offers the fields of a previewable kind (`SCHEMA_PREVIEW_FIELD_KINDS`), and removing that field clears it; block pickers list node schemas, option sources enum schemas. The server checks the same rules on save (see [Schemas](../../roadmap/database-structure.md#schemas)) and a refusal (400/409) shows its reason in the error toast.

Both editors read their schema live (`SchemaService.findOne`) and the space's other schemas from `SpaceStore.schemas()` (what a block picker or an option source offers); a change elsewhere keeps unsaved edits. Save sends `SchemaUpdate` built from the form (only the settings: the server refuses other keys) and shows the schema the server answers, unless the form changed while it saved.

Supported field kinds:
`text`, `textarea`, `richtext`, `markdown`, `number`, `color`, `date`, `datetime`, `boolean`, `option`, `options`, `schema` (embed node), `schemas` (array of nodes), `link`, `reference`, `references`, `asset`, `assets`

Every field has a name (2 to 30 characters: a lower-case letter first, then letters, digits and `_`, a letter or digit
last; never holding `_i18n_`), a display name (up to 30), a description (up to 250) and `required`. The rest depends on
its kind (`packages/shared/src/models/schema.model.ts`):

| Setting | Kinds |
|---|---|
| `translatable` | every kind but `reference`, `references`, `schema` and `schemas` |
| `minLength`, `maxLength` | `text`, `textarea`, `richtext`, `markdown` |
| `minValue`, `maxValue` | `number` |
| `source` (an enum schema) | `option`, `options` |
| `minValues`, `maxValues` | `options` |
| `schemas` (the node schemas allowed) | `schema`, `schemas` |
| `path` (the folder to pick from) | `reference`, `references` |
| `fileType` | `asset`, `assets` |

A minimum is at most its maximum, and lengths and counts are whole numbers, not negative (`schemaFieldRangeProblems`).

`date` and `datetime` have no earliest or latest date yet ([roadmap](../../roadmap/date-min-max.md)); `references`, `assets`
and `schemas` no count limits ([roadmap](../../roadmap/list-count-limits.md)).

## EditEnumComponent (routed)

Editor for `enum` schemas. Each entry has a `name` (display) and a `value` (stored: up to 50 characters, a letter first, then letters, digits, `-` and `_`, a letter or digit last; each value once). Protected by `isFormDirtyGuard`.

## Dialogs

| Dialog | Purpose |
|--------|---------|
| `AddDialogComponent` | Pick type (Root / Node / Enum), enter ID and display name |
| `EditIdDialogComponent` | Rename schema ID |
| `ExportDialogComponent` | Confirm the export of every schema |
| `ImportDialogComponent` | Pick a `.localess.zip` / `.lls.zip` → an import task |
| `ConfirmationDialogComponent` | Delete confirmation |

**The ID (a schema's `name`)** follows one rule wherever a schema is made: the dialogs (`SchemaValidator.ID`), the App
API create and rename, the push (Management API, `localess-js`) and the `.localess.zip` import all check `zSchemaName`
(`@localess/shared`): a letter first, then letters, digits, `-`, `_` and `.`, a letter or digit last, 2 to 50
characters, and not a name whose type name starts with `Localess` (`RESERVED_SCHEMA_PREFIX`: `localess-hero` is refused,
`locales-switcher` is not). Localess gives that prefix to its own types, the OpenAPI spec's fixed components
(`LocalessContent`, `LocalessLinks`, …) and the types `localess type generate` declares, so a schema may be called
`content` or `assets`, and Localess can add a type without a clash. The export of a space whose names follow the rule
always imports again. The dialogs suggest PascalCase from the display name (and **Normalize ID**), but take any name the
rule allows. Names stored before 5.0.0 are kept as they are; only a new name or a rename is checked. A stored schema
that has the name of a fixed component (`localessAssets`) is `LocalessAssets2` in the OpenAPI spec; a push or an import
that has a reserved name is refused until the schema is renamed.

**One type name per schema.** A schema's type name is its name in PascalCase (`schemaTypeName`), which the CLI and the SDKs
name its type and component by. No two schemas of a space take one type name (`hero-banner` and `HeroBanner`), nor two that
differ only in case (`HeroCard` and `Herocard`: macOS and Windows take their component files for one). The dialogs say so
while typing (`SchemaValidator.typeNameFree`); the server checks it in the write, one write at a time per space
(`lockSchemaNames`), so of two people who add clashing names at the same moment one is refused.

**In the OpenAPI spec**, a schema's component has its type name (`schemaTypeName`: `hero-banner` is `HeroBanner`,
`blog.post` is `BlogPost`), as `localess type generate` names its type. `_schema` keeps the name as written; the
discriminators map it to the component.

## Services Used

| Service | Purpose |
|---------|---------|
| `SchemaService` | `findAll` (every schema, for `SpaceStore`), `findOne` (live), `findUsage`, `create`, `update` (a component's or an enum's settings: `SchemaUpdate`), `rename`, `remove` |
| `TaskService` | Create the export and import tasks |
| `NotificationService` | Toast feedback |

## Schemas as Code

Schemas can also be managed code-first with `@localess/schema` + `@localess/cli`:

- `localess schema pull` — generates TypeScript definition files from the space (`GET /api/management/v1/spaces/:spaceId/schemas`, management token in `Authorization: Bearer`).
- `localess schema push` — writes code-defined schemas back (`POST /api/management/v1/spaces/:spaceId/schemas`, management token in `Authorization: Bearer`): creates and updates only, schemas left out of the code are kept (delete them here, in the app). `--dry-run` is checked and printed by the CLI and sends nothing. A push that changed something refreshes open schema views (one `schemas` change event).

See [V1 API](../../v1-api.md) for the endpoint contract.
