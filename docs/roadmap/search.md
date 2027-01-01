# Search for contents and assets (TODO)

> Status: partly built: `?search=` on the Contents and Assets pages and both pickers (see "What exists on the server"); the rest to do (2026-10-18), from the PR #74 review. Related: [Contents](../features/spaces/contents.md) ·
> [Assets](../features/spaces/assets.md) · [Contents (large) template](contents-large-template.md) ("Seen while
> designing") · [Shared components: filter toolbar](../components/README.md)

## What exists on the server

`?name=` (a name prefix) is gone. The App API lists (`GET /api/app/spaces/:spaceId/contents`, `…/assets`) are paged on
the server and take `?search=`: a case-insensitive contains, wildcards literal, on the name and the slug for contents,
on the name for assets; within the folder, or with `?deep=true` everything under it (see
[Pagination](../server/pagination.md)). The Contents table and the References picker show it with a scope (This folder
/ Including subfolders), and so do the Assets page and the assets picker (`apps/e2e/tests/assets/search.spec.ts`). What stays open below is ranking, accents, more
fields and the index.

## Decided

- **Not in pagination round 2** (the user's decision, 2026-10-19): the Assets folder list and the assets picker are
  paged on the server, with folder navigation only; their search box waits for this design
  ([Pagination](../server/pagination.md)).
- **Search is its own parameter** (`?search=` or `?q=`), not a new meaning of `?name=`: a parameter named `search`
  promises "find what I mean" (contains, several fields, maybe ranked), and callers of `?name=` rely on its exact match.

## To decide when it is designed

- **Where:** the Contents page, the Assets page, the references and assets pickers, the Link field's document list
  (today it renders every document of the space).
- **Which fields:** contents by name, slug, full slug, maybe field values (titles); assets by name, alt text, maybe type.
- **Assets, as proposed in round 2:** a "Search names..." box on the Assets page and in the assets picker, a
  case-insensitive contains on the name (alt text open), within the open folder, cleared when the folder changes, on top
  of the paged list (`search` next to `Pageable`).
- **How it matches:** contains or word start; case and accents (`unaccent`; the lists filtered in the browser already
  ignore accents on Latin and Greek letters, `searchText` in `@localess/shared`, so the server's
  `?search=` should match the same way); ranking (Postgres full text or trigram
  similarity, `pg_trgm`), and the index it needs.
- **Scope:** the whole space, or the open folder and below; how results show their folder (the path).
- **Paging:** search results paged on the server, unlike today's folder lists.
