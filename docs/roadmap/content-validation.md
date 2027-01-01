# Content checked against its schema, on the server too (TODO)

> Status: agreed 2026-12-29, not started. Related: [Database structure](database-structure.md#to-do) ·
> [Contents](../features/spaces/contents.md) · [Publish Flow](../publish-flow.md)

## Problem

The rules of a schema's fields (`required`, lengths, number limits, …) are checked by the editor's Save only
(`validateContent()` in `features/spaces/contents/shared/content-helper.service.ts`). The server checks that a value is
one of the shapes the editor stores (`zContentData`), not that it fits its field, and **Publish checks nothing**.
Tried on 2026-12-29, each of these was published and served:

| Case | Served |
|---|---|
| A new document never filled in, its title required (Contents → Publish, or a folder's publish) | A page without `data` |
| A required field added to the schema after the last save | A page without that field |
| `PUT …/data` with a number as title, -5 for a minimum of 0, "tomorrow" as date | Exactly those values |

## Decided

**One set of rules, used by the editor and the server, on Save and on Publish.** The rules in the schema are there to
hold; Save does not let an incomplete document through (considered, as other CMSs do for drafts, and turned down).

- **The rules live in `@localess/shared`**: built from a block's schema (`blockSchema(schema, { schemas, locales,
  defaultLocale })` or a plain function answering a list of errors). They replace the editor's `validateContent()`.
- **What is checked**, in every locale and in nested blocks a field still lists: the type of the value, `required` (default locale
  only, as today), `text` / `textarea` / `markdown` / `richtext` lengths (of its text), `number` limits, the counts of lists, `color`
  `#rrggbb`, `date` `YYYY-MM-DD` and `datetime` `YYYY-MM-DDTHH:mm` with their earliest and latest, `option` / `options` values of the source enum, `link` / `reference` /
  `asset` shapes, link URLs that run script, `schema` / `schemas` blocks of the allowed schemas.
- **Save** (`PUT …/contents/:id/data`) and **Publish** of a document answer 400 with the list: the block, the field, the locale,
  the rule. The editor shows it in its Errors list.
- **A new document** still starts empty; it can not be published until it is filled in.
- **A schema change touches no document**: drafts stay as they are and published documents stay online. The new rules apply
  at the next save or publish (a `text` field made a `number`: its old text has to be corrected first).
- **Values that point to something deleted** count as no value, as in the editor today (`liveValue()`): they are refused only
  where that leaves a required field empty.

## Open

- **Publishing a folder** with some invalid documents. Proposed: publish the valid ones and list the skipped ones with their
  reasons; or publish nothing until all are valid.
- **Publish with unsaved changes** publishes the last saved version today, without a word. Proposed: save first, and
  publish nothing when the save is refused.
- `required` for documents and files that were deleted: the server has to look them up on save and publish.
- Documents imported from Firebase, cloned ones and the space templates write drafts of their own: unchecked, until their
  first save or publish.
- **Very deep documents:** rich text or blocks nested about 800 levels deep overflow the stack in `zContentValue`, and the
  save answers 500 (the server goes on). No real document comes near. Proposed: refuse more than 200 levels where
  `hasMoreValuesThan` (`infra/http/json-body.ts`) counts the values, with the same 413.
- `datetime` stays local time without a timezone.
- Mock-ups of the publish errors and the folder's result come before building.
- The [count limits of lists](list-count-limits.md) and the [earliest and latest dates](date-min-max.md) are shared rules already
  (`packages/shared/src/field-limits.ts`, 5.4.0), checked by the editor only: the server takes them from there.
