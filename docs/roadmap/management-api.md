# Management API: what is planned (TODO)

> Status: one item to do, publishing translations; what a push loses and deleting schemas are done (5.4.0). From a review of
> the Management API (2026-12-13). Related:
> [V1 API: Management API](../v1-api.md#management-api) · [API tokens](../auth-tokens.md) ·
> [Translations](../features/spaces/translations.md) · CLI: `@localess/cli` in the `localess-js` repository

The Management API (`/api/management/v1/spaces/:spaceId`, `Authorization: Bearer mgt_…`) serves the CLI: the space,
the OpenAPI document of its content models, schema pull and push (and the delete of unused schemas), translation keys and stored values, and the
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

## Say what a schema push takes off the site (done, 5.4.0)

`POST …/schemas/losses` answers it, the CLI asks before it pushes, and the push is refused unless it names what was accepted:
[V1 API](../v1-api.md#what-a-push-takes-off-the-website-post-schemaslosses),
[how it counts](schema-usage-in-blocks.md#part-2-nothing-leaves-the-site-unasked-done).

## Delete schemas from the CLI (done, 5.4.0)

`POST …/schemas/left-out` says what uses each schema that a push does not have, and the push deletes the unused ones it names
(`deleteUnused`): `localess schema push --delete-schemas-not-in-code`. One in use is never deleted:
[V1 API](../v1-api.md#schemas-a-push-leaves-out-post-schemasleft-out),
[the rule](schema-usage-in-blocks.md#part-6-never-deleted-while-in-use-done).
