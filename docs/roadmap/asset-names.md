# Asset names: validation (done) and duplicates (TODO)

> Status: N1 and N3 done (2026-12-30), N2 (a duplicate check) to do. Related:
> [Assets](../features/spaces/assets.md) · [Content and asset trees](content-asset-tree.md) ·
> [E2E test plan](../../apps/e2e/TEST-PLAN.md)

Upload takes a file's name as it is, so a dialog must accept every name an upload gives; else Save stays disabled for a
change to the alt text only.

| | Upload (file picker, drop, paste, link), Move | Create Folder / Edit File / Edit Folder | Server (`asset.zod.ts`) |
|---|---|---|---|
| Length | any (from the file name); over 250 cut by the server | 1–250 (`AssetValidator.NAME`) | 1–250 (`zItemName`, trimmed); an upload's name is cut instead of refused |
| Spaces around | kept as uploaded | accepted, removed by the server on Save; only spaces: refused | trimmed |
| Name already in the folder | allowed, even the exact same name and extension | allowed since 2026-10-22 (N2) | allowed: "Names may repeat in a folder" (`schema.ts`, `assets_parent_idx`) |

The limit is `ITEM_NAME_MAX_LENGTH` in `@localess/shared`, the same for documents and content folders. Upload cuts a longer
name between two characters, never inside an emoji (`cutText`, since 5.4.0); the stored file has a name of its own
(`toOriginalName`: plain ASCII, up to 150 characters). A longer name stored before 5.4.0 keeps working; the dialogs ask to
shorten it.

## N1. A file with a short name can be edited (done 2026-12-30)

`ab.png` uploads fine (name `ab`). The dialogs asked for at least 3 characters and refused spaces around the name, so
such a file could only be edited by renaming it. Now one character is enough, and spaces around are removed on Save.
Test: `assets/rename.spec.ts` › "a file with a short name or spaces around it takes an alt text without a new name".

## N2. Duplicate names: allowed everywhere (upload, Move, the dialogs)

- Uploading `logo.png` into a folder that has `logo.png` gives two `logo.png`
  (`assets/upload.spec.ts` › "a name that exists in the folder can be uploaded again").
- Moving a file or folder into a folder that has the same name is allowed too: the Move dialog checks nothing and
  the server neither, so moving `hero.png` into a folder with `hero.png` gives two (`assets/move.spec.ts` ›
  "roadmap check: moving into a folder with the same name gives two").
- Creating a folder, or renaming a file or folder, to a name the folder has is allowed too (done 2026-10-22, with the
  paged Assets list): the dialogs' client-side `reservedNames` check is gone (`assets/rename.spec.ts` › "accepts a name
  another asset in the folder has", `assets/folders.spec.ts` › "accepts a name the folder already has").
- **Decided for now (2026-10-19, the user, with pagination round 2, see [Pagination](../server/pagination.md)):
  duplicates are allowed everywhere.** Once the folder list is paged, the dialogs only hold one page, so their
  `reservedNames` check is dropped: Create Folder, Edit File and Edit Folder accept a name the folder has, as upload and
  Move do. The two e2e tests above pin the duplicate being accepted.
- **Later: a duplicate check**, on the server so it holds whatever the folder size, in every place at once (upload,
  Move, the dialogs). Decide one rule for all three places, e.g. unique per folder by name **and** extension for files and by name for
  folders, enforced by the server (a unique index, 409) and mirrored in the dialogs and on upload (rename or refuse).
  Existing duplicates would need a migration or must stay allowed.

## N3. Edit Folder takes 250 characters (done 2026-12-30)

Its input stopped at 100, while Create Folder allows 250, so a folder with a long name couldn't be saved unchanged.
Test: `assets/rename.spec.ts` › "a folder takes a name of up to 250 characters, and a long one can be edited".
