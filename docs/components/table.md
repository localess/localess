# `ll-table` — Material-free table stack

> Related: [Components index](README.md) · [Paginator](paginator.md) · [Filter Toolbar](filter-toolbar.md) · [Spartan UI Migration](../spartan-ui-migration.md) · [Frontend Architecture](../frontend-architecture.md)

## Overview

A from-scratch, Material-free table stack in `apps/web/src/app/shared/components/table/`, paired with
[`ll-paginator`](paginator.md). It mirrors the CDK/Material APIs (`MatTable`, `MatTableDataSource`,
`MatSort`) closely enough that migrating a `mat-table` is mostly find-and-replace, but is built on
signals throughout — no `BehaviorSubject`/`Subject` plumbing.

It lives in `apps/web/src/app/shared/components/` rather than `packages/ui` because that directory is the vendored
Spartan Helm layer (`components.json` `componentsPath`); `ll-table` is project-owned and composes
`Hlm*` directives rather than being one of them.

**The `MatTable` migration is complete.** `LlTableImports`/`ll-table` is used by 13 components —
`locales`, `tokens`, `visual-editor`, `contents`, `references-select-dialog`, `assets-select-dialog`, `members`,
`schemas`, `assets`, `webhooks`, `webhook-detail`, `admin/spaces` and `admin/users`.
A full-codebase search finds zero remaining `mat-table` or `mat-paginator` usages under `apps/web/src/app/`.

## Usage

There are two ways to feed a table:

- **Paged on the server** (most lists: Contents, Assets, Users, Webhooks, …): a `PagedList` holds the page, sort
  and filters, `pagedResource` reads the page live, and the table only shows it. The step-by-step is in
  [Pagination](../server/pagination.md); see [Reference consumers](#reference-consumers).
- **In the browser**, when every row is loaded anyway (Schemas): `TableDataSource` sorts, filters and pages,
  as below.

```typescript
imports: [LlTableImports, LlPaginatorImports, /* ... */],
```

```typescript
readonly sort = viewChild.required(TableSort);
readonly paginator = viewChild.required(Paginator);

private readonly injector = inject(Injector);
private readonly items = signal<Schema[]>([]);
readonly dataSource = new TableDataSource<Schema>(this.items, this.injector);

ngAfterViewInit(): void {
  this.dataSource.sort = this.sort();
  this.dataSource.paginator = this.paginator();
}
```

```html
<div llTableContainer>
  <table ll-table [dataSource]="dataSource" llTableSort>
    <ng-container llColumnDef="id">
      <th llHeaderCell *llHeaderCellDef llTableSortHeader="id">ID</th>
      <td llCell *llCellDef="let element">{{ element.id }}</td>
    </ng-container>
    <tr ll-header-row *llHeaderRowDef="displayedColumns; sticky: true"></tr>
    <tr ll-row *llRowDef="let row; columns: displayedColumns"></tr>
    <tr *llNoDataRow>
      <td [attr.colspan]="displayedColumns.length">No data yet.</td>
    </tr>
  </table>
</div>
<ll-paginator [sticky]="true" [length]="dataSource.filteredData().length" />
```

## API

Directive and selector names are the `mat*` names with `ll` swapped in. Everything is exported from
the `table.imports.ts` barrel as `LlTableImports`.

| Material | `ll-table` equivalent | Notes |
|---|---|---|
| `MatTableModule` (`mat-table`, `matColumnDef`, `matHeaderCellDef`, …) | `LlTableImports` (`ll-table`, `llColumnDef`, `llHeaderCellDef`, …) | Also `llCellDef`, `llHeaderRowDef`, `llRowDef`, `llFooterCellDef`, `llNoDataRow`. |
| — | `llColumnDefClass` | No Material equivalent. Applies a class to the header/data/footer cell of that column in one place. |
| `MatTableDataSource` | `TableDataSource<T>` (`table-data-source.ts`) | Takes a `Signal<T[]>` (or plain array) plus an `Injector` (`inject(Injector)` in the component). Exposes `filteredData` / `sortedData` / `renderedData` signals instead of subjects. |
| `MatSort` / `matSort` | `TableSort` / `llTableSort` (`table-sort.directive.ts`) | `active` / `direction` are `model()` signals instead of `@Input`/`@Output` pairs. |
| `mat-sort-header` | `llTableSortHeader` | Same click/keyboard behaviour and arrow indicator, no Material dependency. |
| `MatPaginator` | `Paginator` / `ll-paginator` | See [Paginator](paginator.md). |

## Behaviour

- **Sorting and filtering are signal-derived.** `TableDataSource` recomputes `filteredData` →
  `sortedData` → `renderedData` as signals, so a change to the source array, the sort, or the filter
  propagates without any manual subscription.
- **Filtering** is driven by `dataSource.filter`; see [Filter Toolbar](filter-toolbar.md) for the
  standard way to produce that value and a matching predicate.
- **Pagination in the browser** is wired by assigning `dataSource.paginator` in `ngAfterViewInit`, exactly as with
  Material. A list paged on the server assigns neither `sort` nor `paginator`: its `TableDataSource` holds one page.
- **Rows are tracked by their `id`.** Lists update live: every change reads the list again, each row a new object. A
  row whose id is still there is kept and shows the new data, so its open menu stays open and keyboard users keep their
  place; a deleted row takes its menu with it (so does a change that removes the menu item in focus, e.g. Set as Default
  on the locale that became the default: CDK closes the menu). A row without an `id` is drawn again. `[trackBy]` replaces the rule for
  one table. With `[multiTemplateDataRows]` (the webhook log) rows are not tracked by id: the rows of one entry share it.

## Working on this component

### A kept row must be told to redraw

CDK gives a kept row its new data but doesn't mark the page for a check. `LlTable.renderRows()` does it
(`markForCheck`). Without it an OnPush page that reads nothing of the rows itself goes on showing the old text, with no
error anywhere. `table.spec.ts` › "keeps the rows when the list is read again, and shows what changed" fails then; its
host component is OnPush and reads nothing of the rows on purpose.

### Declare shared column classes once, via `llColumnDefClass`

Put a shared class on `llColumnDef` rather than repeating it on both `<th>` and `<td>` (and `<tfoot>`
if the column has a footer cell). `LlColumnDef` folds it into CDK's own `_columnCssClassName` array,
which `BaseCdkCell` already applies to whichever cell it constructs — the same mechanism behind the
existing `ll-column-<name>` classes:

```html
<!-- ❌ Before — repeated on every cell -->
<ng-container llColumnDef="id">
  <th llHeaderCell *llHeaderCellDef class="hidden @5xl/table:table-cell">ID</th>
  <td llCell *llCellDef="let element" class="hidden @5xl/table:table-cell">{{ element.id }}</td>
</ng-container>

<!-- ✅ After — declared once on the column -->
<ng-container llColumnDef="id" llColumnDefClass="hidden @5xl/table:table-cell">
  <th llHeaderCell *llHeaderCellDef>ID</th>
  <td llCell *llCellDef="let element">{{ element.id }}</td>
</ng-container>
```

### Responsive columns use `@container`, not media queries

`div[llTableContainer]` carries `@container/table` (a named container-query root), so a column can
hide on narrow layouts by reacting to the *table's* width rather than the window's. Combine it with
`llColumnDefClass` as above.

### Sticky header/paginator depends on a height-bounded scroll ancestor

Both `*llHeaderRowDef="…; sticky: true"` and `<ll-paginator [sticky]="true">` are plain CSS
`position: sticky`, which only works against the **nearest ancestor that is an actual,
height-bounded scroll container**.

`div[llTableContainer]` composes `HlmTableContainer` (`relative w-full overflow-x-auto`), so a wide table scrolls
sideways inside it instead of widening the page. That also makes it a CSS scroll container without a bounded height:
**a `sticky: true` header row inside it does not stick to `main`**. This is accepted for now; sticky header rows are a
follow-up (see the comment in `table-container.ts`). The paginator is placed after the container, not inside it, so
the container does not catch it.

For the paginator, the real scrolling ancestor for every feature page is `<main hlmSidebarInset>` in
`apps/web/src/app/features/features.component.html`, which must carry both a **definite height** (`h-svh`)
*and* `overflow-y-auto`. `min-h-svh` on the sidebar wrapper is only a floor, not a fixed height, so
`main` needs its own explicit height for `overflow-y-auto` to bound and scroll its content. **If
paginators stop sticking anywhere in the app, check that pair of classes on `main` first**,
before touching individual table pages.

For a `<ll-paginator>` inside a dialog, see
[Spartan UI Migration → Sticky Paginator](../spartan-ui-migration.md#sticky-paginator)
— same `sticky` input, different scrollable ancestor: the dialog's scrolling middle
`<div class="min-h-0 overflow-x-hidden overflow-y-auto">` between `<hlm-dialog-header>` and
`<hlm-dialog-footer>` (e.g. `references-select-dialog`, `assets-select-dialog`).

## Reference consumers

- **Paged on the server:** `apps/web/src/app/features/spaces/contents/contents.component.*` — a paged list + `pagedResource`,
  sorting through `onSortChange()`, and clickable rows.
- **In the browser:** `apps/web/src/app/features/spaces/schemas/schemas.component.*` — `TableDataSource` with
  `sort`, `paginator` and `filterPredicate`, over a list `SpaceStore` holds anyway.
