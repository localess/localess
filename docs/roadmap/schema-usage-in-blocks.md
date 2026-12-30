# A node schema's blocks in documents (usage done, warning TODO)

> Status: part 1 done (2026-12, for 5.4.0): the blocks count as usage. Part 2, the warning when a field stops allowing a
> node, to do. Related: [Schemas](../features/spaces/schemas.md) · [Contents](../features/spaces/contents.md) ·
> [Database structure](database-structure.md#schemas)

## The problem

1. A developer takes `banner` off the list of `page.body` (or deletes the field). It is saved without a word, though
   documents hold banner blocks. The published site still serves them.
2. The next publish of such a document, whatever the reason, leaves the block out (`extractContent()`,
   `isListedBlock()` in `packages/shared/src/content.ts`). It stays in `contents.data`; the editor flags it.
3. Nothing listed `banner` any more, so it could be renamed or deleted. Its blocks then belonged to no schema: read-only
   in the editor, and only a schema recreated by hand with the same name brought them back.

## Part 1: the blocks count as usage (done)

`GET …/schemas/:id/usage` answers `blocks: { count, first }` next to `fields` and `contents`: the documents whose draft
holds a block of the node **where the editor shows it** (`holdsBlockOf()`). While there is one, rename and delete are
refused (409), and the two dialogs list the documents.

| Where the block is | Counts | Why |
|---|---|---|
| In a block field that lists its schema, or no longer does | yes | the editor shows it, with Remove |
| Inside another block, at any depth | yes | the same |
| Inside a block whose own schema was deleted | yes | the editor lists the blocks it holds |
| Under a key the schema has no block field for (the field was deleted) | no | nobody can see it or remove it: the schema could never be deleted |
| In the published snapshot only | no | the next publish builds it from the draft |

So whatever counts can be removed in the editor, and nobody gets stuck. Only the app renames and deletes schemas: the
CLI's push creates and updates, and is not concerned.

## Part 2: say it when a field stops allowing a node (to do)

Step 1 is where content leaves the site. On the save of a schema that takes a node off a list, or drops a block field,
say how many documents hold its blocks there, and which, before saving: a warning, not a refusal (it is often on
purpose). To decide: whether the CLI's push reports it too.

Not planned: removing the blocks from every document at once.
