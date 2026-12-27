# F28 — Live edits carry resolved links, references and assets

**Status:** Platform and SDK done (2026-12-22); the SDK side ships in `@localess/*` 5.0.0 (`localess-js`, same F-number — its
file holds the SDK-side detail).
**Recorded:** 2026-10-04, from the platform ↔ SDK sync audit.

## Problem

Visual Editor live edits sent only the document's field data. The `links`, `references` and `assets` maps the app fetched at
page load never changed during editing, so a link, reference or image picked in the editor didn't resolve in the preview:
links went to `/not-found`, references rendered empty, images lost `alt` and dimensions.

## What the platform does

- `input` / `change` carry optional `links`, `references` and `assets`, in the API's shapes, for the ids in `data`:
  [Visual Editor Bridge](../features/spaces/contents.md#visual-editor-bridge).
- `POST /api/app/spaces/:s/contents/resolve` answers them with the code that serves a draft on the CDN API. The first
  proposal had no endpoint; since then the editor holds light lists only (no `alt`, no `createdAt`, no data of referenced
  documents).
- The CDN API answers a map that was asked for as `{}` when nothing resolves (it was left out). An SDK takes a map from an
  edit only when the page asked for it, so the preview never hides a forgotten `resolveLink`.

## Out of scope

- References inside references: one level, as the API.
