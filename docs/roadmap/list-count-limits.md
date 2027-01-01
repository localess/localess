# Count limits for `references`, `assets` and `schemas` fields (done)

> Status: done in 5.4.0 (2027-01). Kept as the record of what was decided. Related:
> [Schemas](../features/spaces/schemas.md) · [Contents](../features/spaces/contents.md) · [Dates](date-min-max.md)

Only an `options` field took `minValues`/`maxValues`. "Three related articles", "one to five gallery images" or "at most
four blocks" could not be said in the schema, and websites had to enforce them where they render.

## What was decided

- **The same two optional settings** on `references`, `assets` and `schemas`, with the rules of `options` (whole numbers, not
  negative, min ≤ max), on every path: the schema editor, the push, the OpenAPI document, `@localess/model`,
  `@localess/schema` and the CLI.
- **A minimum is not "required".** Without `required` the list is empty or has at least the minimum. 0 is no limit.
- **The document says "3 of 5"** next to the field's name, and "at least 2" once there is an entry (at once when the field is required). At the maximum Add and Clone are disabled and say why, and the pickers say how
  many more can be added. Too many or too few refuse the Save. Nothing is removed by itself: a list that is over a new maximum stays as it
  is until somebody edits the document.
- **Entries that point to something deleted do not count**, as the API leaves them out (`liveCount()`).
- **The minimum is lifted** while the field is deprecated, or everything it could be filled with is: it asked for what can't be added.
- **Each locale's own list is checked**, as the other limits are.
- **No question when a schema's limit changes.** No content is taken off the website by it, as with the other limits.

The rules are in `packages/shared/src/field-limits.ts` (`entryLimits`, `entryLimitBroken`). Checked by the editor's Save; the server
follows with [content validation](content-validation.md).
