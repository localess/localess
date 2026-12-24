# Earliest and latest dates for `date` and `datetime` fields (TODO)

> Status: to do, asked for while reviewing the field kinds (2026-12). Related:
> [Schemas](../features/spaces/schemas.md) · [Contents](../features/spaces/contents.md)

A `date` or `datetime` field accepts any date. A schema cannot say "not before 2020" or "not after today", the way
`minValue`/`maxValue` bound a `number`.

## Proposal

- Two optional properties, `minDate` and `maxDate`, in the field's own format: `YYYY-MM-DD` for `date`,
  `YYYY-MM-DDTHH:mm` for `datetime`. `minDate` is not after `maxDate`.
- Every path takes them: the shared zod (push, import, App API), the web schema editor, `@localess/model`'s
  `SchemaField`, and `@localess/schema`'s `defineField` and `validate()`.
- The content editor sets the input's `min`/`max`, so the picker greys out the other dates, and refuses a typed
  date outside them on Save, like the other limits (default locale only, a value only, never its absence).
- Open question: relative bounds ("today", "today + 30 days"). They change every day, so a check on Save is all
  they can have; leave them out of the first version.
