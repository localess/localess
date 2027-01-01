# Replace a file everywhere it is used (TODO)

> Status: to do (2027-01-01). Related: [Assets](../features/spaces/assets.md#deleting-a-file-in-use) ·
> [CDN caching](../cdn-caching.md) · [Publish flow](../publish-flow.md)

A file in use can't be deleted, by anyone (done, 5.4.0): today its documents are changed one by one first. **Replace…** would do
that in one step: pick or upload another file, and every document that uses the first one uses the second.

## Decided

- It is the way out of a refused delete; there is no "delete anyway".
- Both versions count, the draft and what is published.

## Proposed, not decided

- **Use another file, rather than new bytes under the same id.** An asset's address never changes, and browsers and CDNs
  keep a file for 365 days: new bytes at the old address would leave visitors with the old picture. Another file has
  another address.
- **The published versions change at once, without a publish:** only the file is swapped, other unpublished edits stay
  unpublished, and the document's state stays as it is (as `movePublishedPaths` does for a renamed folder). The published `cv` moves.
- **Every use is swapped:** asset values, images in rich text, and addresses in Markdown and links, in every locale
  (what `shownAssets` and the published search find). All in one transaction under the assets and the contents lock.
- **The same kind of file only** (an image for an image), or a field for images could hold a PDF.
- The dialog lists the documents first, and says which are online.

## Open

- A document open in another editor: its next save brings the old file back (the last save wins). Once that file is deleted,
  the save would have to be refused.
- A whole folder at once, or one file at a time.
