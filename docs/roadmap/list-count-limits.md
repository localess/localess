# Count limits for `references`, `assets` and `schemas` fields (TODO)

> Status: to do, asked for while reviewing the field kinds (2026-12). Related:
> [Schemas](../features/spaces/schemas.md) · [Contents](../features/spaces/contents.md)

An `options` field takes `minValues`/`maxValues`. The other list fields, `references`, `assets` and `schemas`, take
only `required` (at least one): "three related articles", "one to five gallery images" or "at most four blocks"
can't be said in the schema, and consumers enforce them where they render.

## Proposal

- The same two optional properties, `minValues` and `maxValues`, on `references`, `assets` and `schemas`, with the
  rules `options` has (whole numbers, not negative, min ≤ max: `schemaFieldRangeProblems`), on every path: the shared
  zod (push, App API; imports lenient), the web schema editor, `@localess/model`'s `SchemaField` and
  `@localess/schema`'s `defineField` and `validate()`.
- The content editor checks them on Save like `options` (a value only, never its absence: `required` for that), and
  the pickers say how many more can be added, disabling Add at the maximum.
- On Save a `schemas` field itself is checked for `required` only (its blocks are validated one by one): the count
  would be its second rule, in the same place (`ContentHelperService.validateContent`).
