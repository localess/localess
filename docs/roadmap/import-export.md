# Import / Export

**Status (2026-12-29):** the zip exports and imports are removed, all of them. What stays is one locale of the
translations as flat or nested JSON, both ways, done in the dialog; the Tasks page and everything behind it are gone too. A whole space moves with the full export, still to build
([Space export and backups](space-export-backup.md)).

## What there is

- **Translations, one locale as JSON**, flat or nested ([Import and Export](../features/spaces/translations.md#import-and-export-one-locale)):
  - Export downloads at once (`GET …/translations/export/:locale?format=flat|nested&missing=true|false`, the draft values,
    with the keys that have none as empty texts for a translator, or without them).
  - Import reads the file in the browser, shows what changes, which texts and which keys are new and what stays, and saves on **Import**
    (`POST …/translations/import/check`, then `POST …/translations/import`): missing keys are added, existing ones
    replaced or kept, nothing is deleted, all or nothing. At most 5 MB; more goes through the CLI or in several files.
- **Schemas and translations, with the CLI:** `localess schema pull` / `schema push` and `localess translation pull` /
  `translation push`, over the [Management API](../v1-api.md). Files in a repository, reviewed and repeatable: the way to
  carry them from one space or install to another.

## What was removed

| Removed | When |
|---|---|
| Contents and Assets, export and import | 5.0.0 (2026-10-23) |
| Translations, every locale as a `.localess.zip`, export and import | after 5.2.0 (2026-12-29) |
| Schemas as a `.localess.zip`, export and import | after 5.2.0 (2026-12-29) |
| The Tasks page, the tasks shown on a screen, the task worker and its tables | after 5.2.0 (2026-12-29) |

With them went the `.localess.zip` format and reading the older `.llt.zip` and `.lls.zip`. Migration `0003` drops `tasks` and
`task_logs` and queues the stored files of every export and import for deletion.

**Why:** the user's decision (2026-12-29). The CLI already carries schemas and translation values between spaces, and a zip
per module could never move a whole space. The full export needs a format of its own; the code of this one is in the git history (tag `v5.2.0`)
if it helps.

## Why no tasks

A queue is worth its cost for work that takes minutes and must go on without anyone watching. One by one, no kind needed that
any more (the user's decisions, 2026-12-29):

| Was a task | Is now |
|---|---|
| Zip exports and imports | Removed (above) |
| Regenerate Metadata | Read again by the server itself when the extraction changes ([Assets](../features/spaces/assets.md)) |
| Translate Locale | Small saved steps the browser asks for ([Translate Locale](../features/spaces/translations.md#translate-locale)) |
| Import of one locale | One request: 50,000 keys are compared and written in about two seconds |

An import is also better in its dialog: the changes are shown before they are saved, and the mistakes of a file at once, instead of in the
log of a failed task. What is lost is the history: who imported what, and the file. The full space export will need a runner
again ([Space export and backups](space-export-backup.md)).

## Why Contents and Assets are not here

They are referenced by generated ids: contents from other contents (links, references), assets from contents and from
external sites (CDN asset URLs). Imported into another space, their ids are taken or meaningless, and every reference
would have to be rewritten through an id map; a re-import would duplicate them unless the import remembered that map.
The Firebase-era content import did exactly that wrong (every entry inserted again on a re-import), which is why this
feature was hidden. Translations and Schemas have names a person chose (`key`, `name`) that mean the same in any space.

Contents and Assets move with the full export instead, imported as a new space (everything remapped in one go). If
syncing contents between environments becomes a need, see the options in
[space-export-backup.md](space-export-backup.md).

## Related

- Done: duplicate slugs are impossible. Not by a unique index on `contents (space_id, full_slug)` (`full_slug` is no longer stored) but by
  `contents_slug_idx`, unique per parent ([content and asset trees](content-asset-tree.md)).
