# Schema changes and the content that uses them

> Status: built for 5.4.0 (2026-12): the blocks count as usage (part 1), nothing leaves the site without being accepted, in
> the editor and from the CLI (part 2), deprecated fields (part 3), deprecated schemas, enums and enum values (part 4), a
> field-by-field `schema diff` (part 5), schemas that are never deleted while in use, in the app or from the CLI (part 6). Related: [Schemas](../features/spaces/schemas.md) ·
> [Contents](../features/spaces/contents.md) · [V1 API](../v1-api.md#schema-push-post-schemas) · [Database structure](database-structure.md#schemas)

Two kinds of team are served alike: **app first** (schemas made in the app, `type generate` in the code) and **code first**
(schemas in the code, `schema push`).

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

So whatever counts can be removed in the editor, and nobody gets stuck. The CLI's push counts the same way before it deletes
([part 6](#part-6-never-deleted-while-in-use-done)).

## Part 2: nothing leaves the site unasked (done)

Step 1 is where content leaves the site. Before a schema is saved, its editor, the enum's and the CLI's push ask the server
what the change takes out of the documents (`POST …/losses`, changes nothing). Nothing: it is saved, as before. Something:
each loss is listed with its documents (how many, the first five by path), and saved only once accepted.

**How a loss is found.** `lossesIn()` (`packages/shared/src/schema-loss.ts`) compares what `extractContent()` serves of a document
with the schemas as they are and as the change leaves them, field by field and locale by locale, at any depth, and names the
cause:

| `reason` | The change | A loss for the documents that |
|---|---|---|
| `field-removed` | a field is deleted or renamed (a new name starts empty) | have a value or a block in it, in any locale of the space |
| `schema-unlisted` | a `schema` / `schemas` field no longer allows a node | hold a block of that node **in that field** |
| `kind-changed` | a field's new kind can not take the value: to or from blocks, text → option not in the enum, option → options, rich text → link | have such a value |
| `untranslated` | **Translatable** is turned off | have a value of their own in another locale, unlike the default locale's |
| `source-changed` | an option field takes its values from another enum | have chosen a value that one does not have |
| `value-removed` | a value of an enum is deleted, or its stored `value` changed; a loss of the **enum** | have chosen it, in any schema |
| `kind-mismatch` | the new kind takes the value, but expects another (text → number, asset → assets) | have a value. **Nothing goes**: the site gets the old value as it is. Said apart |
| `translations-restored` | **Translatable** is turned on again | still have a translation from before, unlike what the site shows in that locale now. **Nothing goes**: the old text replaces it. Said apart |

No loss, and no question: text, text area, Markdown, colour, date, date and time and option to text, text area or Markdown;
Translatable turned on where no old translation is left; anything added, reordered, relabelled or deprecated.

- Only what is **served today** counts (`isListedBlock`, `servedValue`, `isEmptyRichText`): an empty text, list or rich text, a
  link without a target, a value of a locale the space no longer has, or a block the field did not allow before is no loss.
- Drafts are read, not published snapshots: a document never published counts too.
- **The draft keeps what goes**, so undoing the change brings it back. Not so the translations of a field that is no longer
  translatable: the document's next save in the editor deletes them (`dropIdleTranslations()`), which the question says. Only
  a document nobody has saved since can bring old ones back.
- **A field that is deleted and added again** under the same name shows its old values and translations again, without a
  question: anything added asks nothing, and the drafts kept them.
- **An enum created in the app** that fields already name (old or imported data: today a field can't name a missing one)
  starts with the options documents have chosen. Until then they are all served, and an empty enum would take them away.
- A push counts as one change: an option field moved to a new enum while the old one is emptied loses nothing.
- Only documents that name an affected schema are read, 100 at a time (`schemasLosing()`), and none when nothing can be lost.

**Nothing else is saved.** The save and the push send back the losses that were accepted (`acceptedLosses`, the answer of
`…/losses` as it is). The server counts again in the transaction that writes, and refuses when a document loses anything not
in the list, saying what (the schema writes of a space run one after another, so two at once can't take away together what
neither takes alone; they wait before they take a database connection, `oneAtATime()`, and past 50 a write answers `503`): `409` in the app, `400 FAILED_PRECONDITION` with `details.errors` and `details.losses` for a push. So a
document saved in between, a colleague's field, an older tab or an older CLI can't take content off the site unseen. More
documents with a loss already accepted don't matter.

- **The safe way out is offered, not only advised.** For a field or an enum value that goes, the dialog's main button is **Mark as
  Deprecated**: it puts back what was deleted, where it was, marked, and saves the rest. For a new kind it says "Better: keep Size as it is, mark it as deprecated, and
  add a new Number field", and Cancel is the main button. Save Anyway stays, as the quieter one.
- When the count fails, the editor's dialog says so and still offers Save Anyway; it only opens if the editor sees a loss
  itself (`possibleLosses()`).
- **CLI**: `schema push` lists the losses and asks; `--accept-data-loss` accepts them, a pipeline without it stops, and `--dry-run` exits
  `1` where the push would stop. A CLI before 5.4.0 is refused altogether (Versions, below part 4).

**Tests.** `packages/shared/test/schema-loss.scenarios.json` lists schema changes with documents and the losses to expect.
`schema-loss.test.ts` checks each against `extractContent()`, and every kind of field changed into every other, both ways:
nothing goes without being said, nothing is said that stays. `apps/server/test/schema-loss-scenarios.test.ts` runs the same
list through the push and the editor's route of a real server and compares what the CDN serves before and after.

Not planned: removing the blocks from every document at once.

## Part 3: deprecated fields (done)

The warning says what would be lost; this is what to do instead while the content is being moved. Every field kind has
`deprecated` (true: deprecated; absent or false: not, and only true is stored) and `deprecatedDescription` (up to 250 characters, used only while it
is deprecated). Fields are `jsonb`: no migration.

| Where | A deprecated field |
|---|---|
| CDN API | is served exactly as before |
| `required` | can't be on together with it: refused by the push, the App API and `validate()`, a type error in `defineField`, and turned off by the switch in the schema editor. So the field can be emptied, and is optional in the OpenAPI document and the generated types |
| Content editor | shows a "Deprecated" badge at the name and the message under it (amber with an icon, above the description where that is text too); hidden while it has no value in any locale ("1 deprecated field without a value is hidden. Show"); a block field takes no new blocks and no copies, those there can be edited, moved and deleted |
| Schema editor | has the badge and the number of documents left, or "Not used any more, can be deleted" |
| OpenAPI document | `deprecated: true`, the message after the description |
| CLI | `schema pull` / `push` carry both keys; `type generate` writes `@deprecated`; both sides must be 5.4.0 (Versions, below part 4) |

- The number is what deleting the field would lose (counted as part 2 does, `collectDeprecations()`), so it reaches zero
  exactly when deleting asks no question.
- Translate Locale leaves the field out, and the blocks in it.
- A switch (`boolean`) has a value as soon as a document is saved, off included. A deprecated one gets none by itself, and has
  **Remove Value**; otherwise its documents could never reach zero.
- The question before a save points at deprecating when a field goes that never was deprecated.

## Part 4: deprecated schemas, enums and enum values (done)

The same two keys, with one meaning everywhere: **it still works where it is used, is not offered for new use, what is left is
counted, and at zero it can be deleted.**

| Deprecated | Still works | Not possible any more | Counts |
|---|---|---|---|
| Root schema | its documents: edit, move, publish | create or clone a document of it (the server refuses too, 409) | its documents |
| Node schema | its blocks: edit, move, delete, served | add or copy such a block (copying the block or document around it is fine) | documents with such a block, and the fields that allow it |
| Enum value | where it is chosen: kept, served, with the badge and the message | choose it | documents that have it |
| Enum | the fields that use it | offered as the source of another field | the fields that use it |

- **Listed, but not to be chosen:** wherever one of these is picked, the deprecated ones come last, after a line, disabled, with the badge
  and the message always in view (`toChoices()`, `ll-deprecated-choice`): the options of a field, the Add Schema menus, Add Document, and the
  Schema and Source pickers of the schema editor (no line there, as its list is searched). So nobody wonders where Banner went, and a
  list with nothing else still opens and says why.
- One can be chosen where it is chosen already, or was when the document was opened, so a wrong click can be undone. The same
  goes for a schema a field names, in the schema editor.
- `required` does not apply to a field whose allowed nodes, or whose enum's values, are all deprecated
  (`hasOnlyDeprecatedChoices()`): nobody could fill it. It stays on, and counts again once something else can be chosen; the schema
  editor says so under the switch. The CLI's `validate` warns about such a field.
- A block already there is never refused: saving content does not look at `deprecated`.
- `deprecated` can always be taken off again, and the message goes with it.
- **The counts**: `GET …/schemas/deprecated`, in the App API and the Management API ([shape](../v1-api.md#what-is-deprecated-get-schemasdeprecated)).
  A schema's `documents` and `fields` are what `findUsage` refuses a delete for. The Schemas list, both editors and `schema diff` show them.
- Schemas have two columns, `deprecated` and `deprecated_description` (migration `0004_deprecated_schemas`); fields and enum values
  are `jsonb`.
- OpenAPI: `deprecated: true` on the schema's component; a deprecated value is named in the enum's description ("Deprecated value
  `blue`: Use Navy"), as OpenAPI has no flag for one.
- **CLI**: `schema pull` / `push` carry both keys everywhere; `type generate`
  writes `@deprecated`; `schema diff` says what is left ("deprecated: 3 documents left").

**Versions.** `schema pull`, `diff`, `push` and `type generate` need 5.4.0 on both sides. An older CLI does not know
`deprecated`, and a push replaces a whole schema: it took off what a colleague had marked in the app, and said
"Different" at most. So the schema routes of the Management API refuse it with a
[426](../v1-api.md#versions-x-localess-version-and-426), which prints the command to update. An older Localess would drop
`deprecated` and can't say what a push loses, so the CLI stops at its first answer. It is a minimum, not the same version:
CLI 5.4.0 works with Localess 5.5.0, and the other way around.

## Part 5: `schema diff` field by field (done)

Under each schema that differs, `schema diff` and the preview of `schema push` list what: settings, fields and enum values
that come, go, differ or move. A field a colleague added in the app reads "in Localess, not in your code; a push deletes it",
and `schema diff` marks what takes content off the site.

## Part 6: never deleted while in use (done)

**A schema that is in use can't be deleted, a page, a block or an enum alike, by nobody and with no option. A part of a schema can,
after a warning.** Without its schema a document can't be opened, so its content could not even be moved: that is no loss somebody can
sensibly accept. A field or a value that goes leaves the document editable, and its value in the draft.

| | In the app | From code (`schema push`) |
|---|---|---|
| Field, enum value or allowed block deleted, field with a new kind | asks; Mark as Deprecated, Save Anyway | asks; `--accept-data-loss` |
| Schema deleted, in use | refused; **Mark as Deprecated** in the same dialog (`InUseDialogComponent`) | kept, and says what uses it |
| Schema renamed, in use | refused (Edit ID); Mark as Deprecated, and "create a new Schema with the new ID first" | the old name is not in the code any more: kept. The new one is created |
| Schema deleted, not used | asks | kept; `--delete-schemas-not-in-code` deletes a deprecated one, and asks for any other (kept in a pipeline) |

- The option's name says what goes. The push doesn't delete by itself, since "not in the code" may also mean "a colleague has just
  made it in the app": that is why one that nobody deprecated needs a yes from a person.
- What is kept fails no push (exit `0`), so a pipeline can always have the option.
- `POST …/schemas/left-out` answers the usage of what a push leaves out **as the push leaves the space**: a field that the push takes
  away no longer counts, and neither does one of a schema that goes too (`leftOutUsages()`), so a block and the enum only it uses go together.
  `onlyWith` names those: when one of them stays, since nobody said yes to it, the CLI keeps the others too, and its dry run says so.
- **Blocks that the push itself hides still count.** A push that deletes the field `body`, with the loss accepted, and asks to delete `banner`
  keeps `banner` while drafts hold its blocks: undoing the change brings them back only with their schema. The next push finds them hidden, as
  in part 1, and deletes it.
- The push deletes in its own transaction and counts again there (`deleteUnused`), after the contents lock and the rows' locks. So do Delete and
  Edit ID in the app: a document being saved at that moment is waited for, and its new block is seen.
  [V1 API](../v1-api.md#schemas-a-push-leaves-out-post-schemasleft-out).

## Later (not in 5.4.0)

| What | Why, and what is known |
|---|---|
| **"Changed in the app since your last push"** | a push only compares code and space, so it can't tell a colleague's change from one made in code. Idea: keep each schema as last pushed (`pushed` jsonb, after parsing, also written by a push that changes nothing) and compare three ways, field by field. Not part of the export |
| **"Copy values to…"** on a deprecated field | moves the values into another field of the same kind, drafts only, on the server; publishing stays with people |
| **A rename that takes the content along** | in the app, or `renamedFrom` in code: today a rename is a delete and a new field |
| **Ask when a field comes back with old values** | a field that is deleted and added again shows what the drafts kept, without a question, and a file it names may be deleted by then (a deleted field is no use): the next publish puts an address on the website that answers 404. Idea: list it as a loss to accept, as `translations-restored` does for translations, and name the files that are gone |
| **A webhook for schema changes** | app-first teams could run `type generate` by themselves; today only `content.*` and `translation.*` events exist |
| **A shorter wait in large spaces** | a delete, a rename or a push that deletes holds the space's contents lock while it reads every document that names the schema, once per schema: saves and publishes wait. Measured with 3,000 documents: 0.7 s for one schema, 3.5 s for 150 in one push. Idea: read each document once and collect the block schemas it shows (`usages()`), instead of `holdsBlockOf` per schema. Keep the lock where it is taken, before any row of a schema, as creating a document does: later it could deadlock |
| **Staging to production** | a docs section: `schema pull` from one space, `schema push` to another |
