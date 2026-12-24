# A node schema's usage does not count the blocks in documents (TODO)

> Status: to do, found while reviewing the schema types (2026-12). Related:
> [Schemas](../features/spaces/schemas.md) · [Contents](../features/spaces/contents.md) ·
> [Database structure](database-structure.md#schemas)

A schema is "in use", and can be neither renamed nor deleted (409), while a field of another schema lists it
(`schemas`/`source`) or a document uses it as its schema (`contents.schema`). The blocks inside documents are not
counted. So a node that no field lists any more can be renamed or deleted while drafts still hold its blocks.

## What happens today

- Usage: `SchemaRepository.findUsage()` (`apps/server/src/modules/schemas/repositories/schema.repository.ts`) checks
  `schemas.fields` and `contents.schema` only.
- A block whose field no longer lists its schema, or whose schema is gone, is left out of what the API serves
  (`extractContent()`, `isListedBlock()` in `packages/shared/src/content.ts`). It stays in `contents.data`: the
  editor flags it, with Remove, and a block of a deleted schema opens read-only (see
  [Contents](../features/spaces/contents.md), stale values).
- So the rule today is: keep the schemas connected. Taking a node off a field's list is what hides its blocks, and
  rename and delete stay refused while any field lists it.

## Options

1. **Count the blocks**: `findUsage()` also counts the contents whose draft holds a block of the schema
   (`jsonb_path_exists(contents.data, 'lax $.** ? (@._schema == $name)')`), and the 409 lists them like the
   documents that use it as their schema. One scan of the space's contents per rename or delete; published
   snapshots need no check, since a publish rebuilds them from the draft.
2. **Offer the cleanup**: when a field drops a node from its list, say how many drafts hold its blocks, and offer
   to remove them at once instead of one by one in each document.
