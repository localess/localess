# Import / Export

**Status (2026-12-29):** the zip exports and imports are removed, all of them. What stays is one locale of the
translations as key-value JSON, both ways. A whole space moves with the full export, still to build
([Space export and backups](space-export-backup.md)).

## What there is

- **Translations, one locale as key-value JSON:**
  - Export downloads at once (`GET …/translations/export/:locale`, the draft values), no task.
  - Import sets that locale's values from a `.json` (the task `translation_import`): missing keys are added, existing ones
    updated, nothing is deleted, all or nothing ([Tasks](../features/spaces/tasks.md)).
- **Schemas and translations, with the CLI:** `localess schema pull` / `schema push` and `localess translation pull` /
  `translation push`, over the [Management API](../v1-api.md). Files in a repository, reviewed and repeatable: the way to
  carry them from one space or install to another.

## What was removed

| Removed | When |
|---|---|
| Contents and Assets, export and import | 5.0.0 (2026-10-23) |
| Translations, every locale as a `.localess.zip`, export and import | after 5.2.0 (2026-12-29) |
| Schemas as a `.localess.zip`, export and import | after 5.2.0 (2026-12-29) |

With them went the `.localess.zip` format, reading the older `.llt.zip` and `.lls.zip`, and the task kinds
`translation_export`, `schema_export` and `schema_import`. Migration `0003` deletes the tasks of those kinds and their
stored files. A single-locale JSON import made before stays in the history.

**Why:** the user's decision (2026-12-29). The CLI already carries schemas and translation values between spaces, and a zip
per module could never move a whole space. The full export needs a format of its own; the code of this one is in the git history (tag `v5.2.0`)
if it helps.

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
