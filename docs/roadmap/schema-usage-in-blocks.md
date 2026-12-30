# A node schema's blocks in documents (done)

> Status: done (2026-12, for 5.4.0): the blocks count as usage (part 1), the schema editor and the CLI's push warn before a
> change takes content off the site (part 2), and a field can be deprecated while its content is moved (part 3). Related: [Schemas](../features/spaces/schemas.md) ·
> [Contents](../features/spaces/contents.md) · [Database structure](database-structure.md#schemas)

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

## Part 2: a warning before content leaves the site (done)

Step 1 is where content leaves the site. Before the schema editor saves, it asks the server what the new fields take out of
the documents (`POST …/schemas/:id/losses`, body `{ fields }`, developers and up, changes nothing). Nothing: it saves, as
before. Something: a dialog lists each loss with its documents (how many, the first five by path). **Cancel** keeps the
unsaved change in the editor, **Save Anyway** saves it. A warning, never a refusal: it is often on purpose.

| The change (`fieldLosses()`, stored fields against new ones) | Counts the documents that serve (`lossesIn()`) |
|---|---|
| `field-removed`: a field is deleted or renamed (a new name starts empty), of any kind | a value or a block in it, in any locale |
| `schema-unlisted`: a `schema` / `schemas` field no longer allows a node | a block of that node **in that field**; one in another field that still allows it does not count |
| `kind-changed`: a field changes between a value, a block and a list of blocks | a value or a block in it |

- Only what is **served today** counts, at any depth (`isListedBlock`, `servedValue` in `packages/shared/src/content.ts`):
  an empty text or list, a link without a target, or a block the field did not allow before is no loss.
- Drafts are read, not published snapshots: a document never published counts too.
- The comparison is with the schema **as stored**, so a field a colleague added since the editor was opened counts too.
- The documents are read as for the usage: the ones naming the schema, 100 at a time, and none when no field is lost.
- When the count fails, the dialog says so and still offers Save Anyway; it only opens if the editor sees a loss itself.

Not covered, all smaller: turning **Translatable** off (the other locales' values are no longer served), one kind of value
changed to another (a text to a number: the old value is still served as it is), and an enum's deleted values (the
editor flags those as [stale values](../features/spaces/contents.md)).

**The CLI's `schema push` asks the same** (`POST /api/management/v1/spaces/:spaceId/schemas/losses`, the push's body, writes
nothing: [V1 API](../v1-api.md#what-a-push-takes-off-the-website-post-schemaslosses)). It lists the losses and asks; `--yes`
skips the question, a pipeline without it stops, `--dry-run` only prints them.

Not planned: removing the blocks from every document at once.

## Part 3: deprecated fields (done)

The warning says what would be lost; this is what to do instead while the content is being moved. Every field kind has
`deprecated` (true: deprecated; absent or false: not) and `deprecatedDescription` (up to 250 characters, used only while it
is deprecated). Fields are `jsonb`: no migration.

| Where | A deprecated field |
|---|---|
| CDN API | is served exactly as before |
| `required` | does not apply (`isFieldRequired()`): the field can be emptied, in the editor, the OpenAPI document and the generated types |
| Content editor | shows a "Deprecated" badge at the name and the message under it (amber with an icon, above the description where that is text too); hidden while it has no value in any locale ("1 deprecated field without a value is hidden. Show"); a block field takes no new blocks and no copies, those there can be edited, moved and deleted |
| Schema editor | has the badge and the number of documents left, or "Not used any more, can be deleted" |
| OpenAPI document | `deprecated: true`, the message after the description |
| CLI | `schema pull` / `push` carry both keys; `type generate` writes `@deprecated`; a push of them to a Localess before 5.4.0 stops, since that one would drop them without a word |

- The number is what deleting the field would lose (`POST …/losses` with the stored fields minus the deprecated ones), so it
  reaches zero exactly when deleting asks no question.
- A switch (`boolean`) has a value as soon as a document is saved, off included. A deprecated one gets none by itself, and has
  **Remove Value**; otherwise its documents could never reach zero.
- The question before a save points at deprecating when a field goes that never was deprecated.

Not covered: deprecating a whole node or an enum's value.
