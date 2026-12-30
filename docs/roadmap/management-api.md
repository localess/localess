# Management API: what is planned (TODO)

> Status: to do (2026-12-13), from a review of the Management API; not needed for 5.0.0. Related:
> [V1 API: Management API](../v1-api.md#management-api) · [API tokens](../auth-tokens.md) ·
> [Translations](../features/spaces/translations.md) · CLI: `@localess/cli` in the `localess-js` repository

The Management API (`/api/management/v1/spaces/:spaceId`, `Authorization: Bearer mgt_…`) serves the CLI: the space,
the OpenAPI document of its content models, schema pull and push (create and update), translation keys and stored values, and the
translation actions (create, update, delete by key; the CLI's `translation push` plans them).
This page records what it should do later, one item per section, each to be decided and built on its own.

## Publish translations (TODO)

**Problem.** A translation push changes the draft only. The CDN's published file moves when someone clicks **Publish**
in the app (`POST /api/app/spaces/:spaceId/translations/publish`, a session, not a token). A pipeline such as "push the
new strings, publish, deploy" stops there and waits for a person.

**Proposal.**

- **Server:** `POST /api/management/v1/spaces/:spaceId/translations/publish`, management token, no body. It does what
  the app's Publish does (`TranslationService.publish`): every locale of the space is snapshotted, the published `cv`
  moves, `translation.published` fires. Answers 200 `{ message, locales }`; errors as on the other Management routes
  (401 without a valid token, 503 while the space is being imported).
- **Path:** the App API's, under the Management prefix, beside `POST …/translations/delete` and
  `POST …/translations/:locale/create|update`; no locale id is `publish`.
- **CLI:** `localess translation publish`, and perhaps `localess translation push --publish` (push, then publish when
  the push wrote something).
- **Tests:** push → publish → the CDN serves the new values; the webhook fires; public and preview tokens are refused;
  a create in a real locale still works beside the new route.
- **Docs:** the route table and a section in [v1-api.md](../v1-api.md), the `management` row in
  [auth-tokens.md](../auth-tokens.md), the CLI README.

**To decide.**

- Whether a dry run is useful (which locales differ from what is published), or the answer is enough.
- Whether a read-only management token (planned separately) may publish: probably not, publishing is a write.
- Publishing per locale: the app publishes all locales together today; keep the API the same unless the app changes.

## Say what a schema push takes off the site (TODO)

**Problem.** The schema editor warns before it saves a change that takes content off the website: a field deleted or
renamed, a node taken off a list ([how it counts](schema-usage-in-blocks.md#part-2-a-warning-before-content-leaves-the-site-done)).
`localess schema push` makes the same change without a word.

**Proposal.** To be built with [Publish translations](#publish-translations-todo), so the CLI changes once for both.

- **Server:** a read-only route beside the push, taking the schemas about to be pushed and answering the losses of each
  (`SchemaLoss`: `reason`, `field`, `schema`, `documents`), from the same `fieldLosses()` / `SchemaRepository.findLosses()`.
  The push has no dry run on the server: the CLI plans it.
- **CLI:** asks before it sends, and prints the losses, with `--dry-run` too.

**To decide.** Whether the push then only warns (a pipeline has nobody to ask), or stops unless a flag allows it.

## Delete schemas from the API and the CLI (TODO)

**Problem.** The schema push creates and updates only. `localess schema push --delete` (a `sync` push that deleted the
schemas the code left out) was removed before 5.0.0: a delete is refused while contents use the schema, and the
Management API exposes no usage, so the CLI could not check a delete before sending it, nor show it in `--dry-run`.
Schemas are deleted in the app today. The push as it is: [V1 API](../v1-api.md#schema-push-post-schemas).

**Proposal.**

- **Server:** a usage read first, e.g. the contents count per schema in `GET …/schemas` or `GET …/schemas/usage`
  (the App API has `GET …/schemas/:schemaId/usage`: fields and contents); then `POST …/schemas/delete` with
  `{ names: string[] }`, refused while a schema is in use (contents, or a field of a schema that stays), all or nothing,
  one `schemas` change event.
- **CLI:** `localess schema push --delete` again (or `schema delete <names…>`), its dry run showing what is in use.

**To decide.**

- Usage in the export or a route of its own; whether a delete skips used schemas (with `skipped`) or refuses the whole call.

