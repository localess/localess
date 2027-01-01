# Replace a file everywhere it is used (done)

> Status: done (2027-01-01, for 5.4.0). How it works: [Replacing a file](../features/spaces/assets.md#replacing-a-file).

A file in use can't be deleted, by anyone. **Replace…** is the way out: pick or upload another file, and every document that uses
the first one uses the second. This page keeps why it works as it does.

## Decided

- **No "delete anyway"**, for an admin neither. The draft and what is published both count.
- **Another file, rather than new bytes under the same id.** An asset's address never changes, and browsers and CDNs
  keep a file for 365 days: new bytes at the old address would leave visitors with the old picture.
- **Published pages change at once, without a publish.** Waiting for a publish would also put every other unfinished edit of those
  documents online. Only the file is swapped; the document's status stays (as for the slugs of a moved folder).
- **The same kind of file only** (an image for an image), or a field for images could hold a PDF.
- **"Delete afterwards" is ticked only when the user came from Delete.** From the file's menu, replacing is the task.
- **A save can't bring back a file that is gone.** Only what a save brings in is checked, so a document that already holds a missing
  file can still be edited and saved.
- **One file at a time**, a folder's too: each needs a choice of its own.

## Not done

- Undo. Replacing the other way round also changes the documents that used the second file before.
- From the Management API or the CLI.
