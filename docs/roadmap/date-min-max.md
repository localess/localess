# Earliest and latest dates for `date` and `datetime` fields (done)

> Status: done in 5.4.0 (2027-01). Kept as the record of what was decided. Related:
> [Schemas](../features/spaces/schemas.md) · [Contents](../features/spaces/contents.md) · [Lists](list-count-limits.md)

A `date` or `datetime` field accepted any date. A schema could not say "not before 2020", the way `minValue`/`maxValue` bound a
`number`.

## What was decided

- **Two optional settings**, `minDate` and `maxDate` (Earliest and Latest in the editor), in the field's own format: `YYYY-MM-DD` for
  `date`, `YYYY-MM-DDTHH:mm` for `datetime`. Both are allowed values, and the earliest is not after the latest. On every path, as for
  [lists](list-count-limits.md).
- **The document** sets the input's `min` and `max`, so the browser's picker offers only the dates between them, and Save refuses a typed
  one outside. An empty date breaks no limit: `required` is for that.
- **Local time without a timezone**, as the value itself.
- **No relative dates** ("today", "today + 30 days"). They change every day, so a document would become invalid without an edit.

The rule is in `packages/shared/src/field-limits.ts` (`dateLimitBroken`).
