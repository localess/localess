# End-to-end test plan

What in Localess can be tested end to end, how, and what is automated today. The suite itself (how a run works,
fixtures, conventions) is described in [README.md](README.md).

**Status:** ✅ automated (spec file in brackets) · ⬜ planned · ➖ out of scope for e2e (covered elsewhere or not
worth it). **Smoke:** tests tagged `@smoke` (`pnpm e2e:smoke`, ~30 s) cover the critical path; the full suite
(`pnpm e2e`, about 7 minutes with CI's settings, split over two jobs there) runs in CI on every push and pull request to
`main` and `dev`.

## How each kind of test works

| Layer | Use it for | How |
|---|---|---|
| **UI** (`ui` project, Chromium) | What a user does: forms, dialogs, lists, navigation, permissions in the shell | Page objects in `tests/pages`; locate by role and label; set up data through the App API (`api` fixture), check the result through the UI *and* the API/CDN |
| **API** (`api` project, no browser) | Contracts other systems depend on: CDN API, Management API, auth and CSRF rules, permissions | `request` / `newClient()` (`anonymousRequest()`); tokens created through the App API |
| **Every UI test** | The app does not break silently | The `page` fixture fails a test on any uncaught error or anything reported to Angular's `ErrorHandler` (the "An error occurred." toast); all traffic except the server under test is blocked (offline install) |
| Unit (`pnpm test`, `pnpm server:test`) | Logic, edge cases, error branches | ➖ not this suite; when an e2e test finds a bug, the fix gets a unit test too |

Rules of thumb: one e2e test per user-visible flow, not per branch; every test owns its data (`space`,
`createUser` fixtures), so tests run in parallel and in any order; a change is checked after a reload or through
the API, not only by the toast.

## Catalogue

### 1. Platform and installation

| Scenario | How | Status |
|---|---|---|
| `/api/health` answers `{status: ok}` | API | ✅ `api/platform` @smoke |
| `/api/config` is public; email and password sign-in only (no `providers`) | API | ✅ `api/platform` |
| SPA served at `/` and on deep links (server-side fallback) | API | ✅ `api/platform` @smoke |
| App API needs a session (401) | API | ✅ `api/platform` |
| CSRF: state-changing calls need `X-Requested-With` (403) | API | ✅ `api/platform` |
| Fresh install: migrations on boot, first admin and "Hello World" seeded | UI, every run starts on an empty database | ✅ `auth/login` |
| Seeded admin (`LOCALESS_ADMIN_PASSWORD`) must choose a new password at first sign-in, through the form | UI (`auth.setup.ts`, every run; the `limits` server's admin through the API) | ✅ `auth.setup` |
| First admin with a **generated** password: logged, in `$LOCALESS_DATA_DIR/initial-admin-password` (0600), deleted once changed | Server test (the e2e servers seed a known password) | ➖ `apps/server/test/first-admin.test.ts` |
| Works without internet access (no fonts) | All external requests aborted in every UI test | ✅ (fixture) |
| CLI `check`, `admin:create` (password from the environment; the new admin signs in), usage | `node apps/server/dist/cli.js` next to the running server (it attaches to the same embedded Postgres) | ✅ `api/cli` |
| Docker image boots and serves the app | CI job `e2e-docker`: builds the image, runs it (embedded Postgres), then the smoke suite against it (`E2E_BASE_URL`) | ✅ CI |
| Released migrations stay as they shipped: `pnpm --filter @localess/server db:release` records them (SHA-256 of the SQL) in `drizzle/released.json` when a release is tagged; an edited, removed or reordered one fails the server tests, and `db:regenerate` refuses to run | Server test | ➖ `apps/server/src/infra/database/released-migrations.test.ts` |
| Upgrade: an installation of the last release, and one of 5.0.0, filled with data and started with the new image: every answer stays the same (contents, translations, files, roles, sessions, tokens, webhook secrets) but for the changes named in `upgrade/changes.ts`, and the smoke suite passes on it | CI job `e2e-upgrade`, `pnpm e2e:upgrade` ([README](README.md#upgrade-test-upgrade)) | ✅ CI |
| External Postgres (`DATABASE_URL`) instead of embedded | CI job `e2e-postgres`: a Postgres 18 service, the whole suite (`E2E_DATABASE_URL`) | ✅ CI |

### 2. Authentication

| Scenario | How | Status |
|---|---|---|
| Anonymous visit goes to the login page | UI | ✅ `auth/login` |
| Wrong password is rejected | UI | ✅ `auth/login` |
| Seeded admin signs in, session survives a reload | UI | ✅ `auth/login` |
| A password someone else chose (Add User): signing in opens only "Choose a new password", the app (also a deep link) sends back to it, the API refuses everything (403) even for an admin; the new password opens everything, the old one stops working | UI + API + the user's session | ✅ `auth/password-change` |
| "Choose a new password" refuses a wrong current password and the same password again (nothing changes), and Sign out leaves | UI + API | ✅ `auth/password-change` |
| Deep link opens in a browser that only has the session cookie | UI | ✅ `auth/deep-link` |
| A page opened while the server restarts (the session check answers 503) waits, says so on the loading screen, then opens signed in on the page asked for | UI | ✅ `auth/deep-link` |
| Logout ends the session | UI + API | ✅ `auth/logout` |
| Reset link from an admin sets a new password; old one stops working | UI | ✅ `auth/password-reset` |
| Invalid or used reset link is refused | UI | ✅ `auth/password-reset` |
| Without SMTP the reset page points to an administrator | Unit test (the e2e server has SMTP) | ➖ `reset.component.spec.ts` |
| Reset by email: the mail's link sets a new password, once; an unknown address gets the same answer and no mail | A mail catcher next to the server (`scripts/start-server.mjs`) | ✅ `auth/password-reset` |
| Login rate limit: too many attempts are refused as such ("Too many sign-in attempts"), also with the right password, not as a wrong password | UI on the `limits` server (3 attempts a minute) | ✅ `limits/limits` |
| Disabled user can not sign in | API | ✅ `api/permissions`, `admin/users` |
| Disabling a signed-in user signs them out at once | UI: user's page gets sent to login after an admin disables them | ✅ `admin/users` |

### 3. Users and roles

Admin → Users tests follow **pre-check → action → post-check**: the state in the UI and the API before, the action in
the UI, then the table (also after a reload), the API, and what the user can now do with their own session.

| Scenario | How | Status |
|---|---|---|
| Add with **Change password at first sign-in** left ticked (the default): the user signs in but may do nothing until they choose their own | UI + API + the user's session | ✅ `admin/users` |
| Add as **Admin**: full access, admin area visible | UI + API + the user's session | ✅ `admin/users` |
| Add as **Space Admin**: opens the space settings, no admin area | UI + API + the user's session | ✅ `admin/users` |
| The global role is a list of None and the five roles, each with what it lets the user do; None chosen at first; also with the keyboard | UI | ✅ `admin/users` |
| Add as **None**: signs in, no access, asked to contact an administrator | UI + API + the user's session | ✅ `admin/users` |
| Adding with a taken email is refused; the existing user is unchanged | UI + API | ✅ `admin/users` |
| Change role Viewer → Admin → None → Editor; access follows each change | UI + API + the user's session | ✅ `admin/users` |
| Add with a space role and no global role: the user opens that space only, another one is a 404 | UI + API + the user's session | ✅ `admin/users` |
| Space roles of a user: add, change, remove; a space is offered once; one no higher than the global role says it has no effect, and is saved | UI + API | ✅ `admin/users` |
| → Admin: the space roles are not shown but kept, and apply again → None | UI + API | ✅ `admin/users` |
| Disable (sign-in refused) / enable | UI + API + the user's session | ✅ `admin/users` |
| Disabling signs out a user who is signed in | UI + the user's open session | ✅ `admin/users` |
| The admin can not disable themself | UI | ✅ `admin/users` |
| Copy password reset link; the user sets a new password with it | UI (clipboard) + the user's browser | ✅ `admin/users` |
| Delete a user (sign-in refused); cancelling keeps them | UI + API | ✅ `admin/users` @smoke |
| Lowering, disabling or deleting a Space Admin reminds of the tokens of their spaces; a developer has none | UI + API | ✅ `admin/users` |
| Email, display name and password of another user | Not a feature: the admin sets them when inviting; later only a reset link (the user changes their own in Me) | ➖ |
| Users are for admins only: a developer has no Users link and the route sends them back; every other role gets 403 on every user route, nothing changed | UI + API | ✅ `admin/users`, `api/user-management` |
| A viewer reads the space without settings, writing actions or admin area; guards redirect elsewhere | UI | ✅ `auth/permissions` |
| Schemas for developers and up; Settings with its Webhooks for space admins; the old webhook addresses redirect | UI | ✅ `auth/permissions` |
| Links and Draft / Published JSON for editors and up: each opens the CDN API, which answers; a More menu left empty is hidden (viewer) | UI + CDN | ✅ `auth/permissions` |
| A viewer reads a document (fields, blocks, locales; Ctrl/Cmd + S and leaving send and ask nothing), a translation in any locale, the assets (a dropped file is not taken, Download only) | UI + requests + API | ✅ `auth/read-only` |
| A role in one space: only that space is listed, with what the role may do; another space's link answers "Space not found" | UI | ✅ `auth/space-roles` |
| Menus, buttons and guards follow the open space's role: switching spaces, a link into a space with another role than the remembered one | UI | ✅ `auth/space-roles` |
| Access given, changed and taken away shows on the open page without a reload; the page of a space that can't be opened any more is left | UI + API | ✅ `auth/space-roles` |
| A role lowered on the open page: Schemas is left for the dashboard (an open dialog closes), an admin page for the start page, told why | UI + API | ✅ `auth/space-roles` |
| Who signs in next in the same tab gets their own spaces and role, live updates included | UI + API | ✅ `auth/space-roles` |
| User without a role is asked to contact an administrator | UI | ✅ `auth/permissions` |
| A viewer reads, and the API refuses their writes | API | ✅ `api/permissions` |
| Role matrix: every App API route × each role, no role, no session (401 / 403 / 404 without a role in the space / let through, never a 5xx); a role in one space passes there only | API, routes and their lists read from the server's `@RequireRole` | ✅ `api/role-matrix` |

### 4. Me (profile)

Each test uses its own user and follows **pre-check → action → post-check** (the page, after a reload, the API, and
whether the account can sign in).

| Scenario | How | Status |
|---|---|---|
| Opens from the user menu; shows email, verification, the global role and what it may do | UI | ✅ `me/profile` |
| An admin is shown as Admin, who may do everything | UI | ✅ `me/profile` |
| Your spaces: every space the user may open, the role in it and whether it is the global or a space role | UI | ✅ `me/profile` |
| Display name: page, user menu, API, after a reload | UI + API | ✅ `me/profile` @smoke |
| Display name of 100 characters; a longer one refused in the dialog | UI + API | ✅ `me/profile` |
| Avatar URL is used; an invalid URL is refused in the dialog | UI + API | ✅ `me/profile` |
| Cancelling the profile dialog keeps everything | UI + API | ✅ `me/profile` |
| Email change: sign-in with the new email only, unverified, same account | UI + API + sign-in | ✅ `me/profile` |
| Email change refused: wrong current password, email of another user | UI + API + sign-in | ✅ `me/profile` |
| Password change: old one stops working, other sessions end, this one stays | UI + a second session + sign-in | ✅ `me/profile` @smoke |
| Password change refused: wrong current password; under 6 characters can't be submitted | UI + sign-in | ✅ `me/profile` |

### 5. Spaces (admin) and space settings

Admin → Spaces and the space settings tests follow **pre-check → action → post-check** (UI, after a reload, and API;
the CDN where a setting changes what it serves).

| Scenario | How | Status |
|---|---|---|
| Create a space; it opens and shows in the switcher | UI + API | ✅ `admin/spaces` @smoke |
| Create: cancelling creates nothing; a name under 3 characters is refused | UI + API | ✅ `admin/spaces` |
| Rename a space (same id); cancelling keeps the name | UI + API | ✅ `admin/spaces` |
| Delete a space with its content; cancelling keeps it | UI + API | ✅ `admin/spaces` |
| Create a space from each template (Empty, E-Commerce, Blog, Marketing Site): its schemas, complete; creating a space is an admin's: a developer is sent back (the templates route answers 403) | UI + API | ✅ `admin/space-templates` |
| Users and Spaces page, sort and search on the server: 25 rows → 20 + 5, sort by Email descending from page 1, a case-insensitive search, an invited user found by the search at once (live) | UI + API | ✅ `admin/paging` |
| More than 100 spaces: a link to the 101st opens it (the store loads every page); past 10 the switcher has a search box (part of a name, "No spaces found") | UI + API | ✅ `admin/paging` |
| Admin → Settings → Integrations: connect Unsplash — a wrong key is refused with what to fix (nothing saved), the right one shows Connected with its hint only (UI, reload, API), and an editor's open Upload menu offers "From Unsplash" without a reload | UI + API + a second session (fake Unsplash in `scripts/start-server.mjs`) | ✅ `admin/integrations` @smoke (skipped against a running server, `E2E_BASE_URL`: no fake Unsplash there) |
| Admin → Settings → Integrations: disconnect Unsplash — the key is deleted and the editor's menu drops "From Unsplash" at once | UI + API + a second session | ✅ `admin/integrations` |
| Integrations set in the environment are read-only (Server configuration, 409); DeepL / Google test calls; Save without testing; the primary translation provider | Server tests (`apps/server/test/integrations.test.ts`, `src/shared/integrations/`) and component specs; the e2e server has no DeepL or Google | ➖ |
| Test templates: the e2e server lists them; the production image (Docker) lists none and refuses one by id (400) | API | ✅ `api/space-templates` (the Docker check @smoke) |
| Switch spaces with the switcher | UI | ✅ `space/navigation` |
| General: rename the space | UI + API | ✅ `space/general` |
| Locales: default locale can not be deleted; add a locale (at the end) | UI + API | ✅ `space/locales` |
| Locales: remove a locale; the CDN serves the default locale's values for it | UI + API + CDN | ✅ `space/locales` |
| Locales: set another default; the old one becomes deletable, missing values fall back to the new one | UI + API + CDN | ✅ `space/locales` |
| Locales: Move Up / Move Down (first and last disabled); the order is not the default | UI + API | ✅ `space/locales` |
| Visual Editor environments: add / edit / remove; a name of 2 (`QA`) and of 50 characters; the next one becomes the default | UI + API | ✅ `space/environments` |
| An environment URL of 600 characters with both placeholders and a token | UI + API | ✅ `space/environments` |
| Environment URL: the buttons insert `{locale}` and `{slug}` at the cursor; a placeholder of an older version opens nothing, said in the list and the dialog | UI + API | ✅ `space/environments` |
| Environments: reorder with Move Up / Move Down; `(default)` follows the first; search (name, URL) and sort by name on the server, the default staying the space's first | UI + API | ✅ `space/environments` |
| Access tokens: public token works on the CDN API | UI + API | ✅ `space/tokens` @smoke |
| Management token shown once, must be acknowledged | UI | ✅ `space/tokens` |
| Created By: names who created a token, says live when they are no Space Admin any more, and changes to who regenerated it | UI (two users) + API | ✅ `space/tokens` |
| Regenerate cuts off the old value; delete removes access | UI + API | ✅ `space/tokens` |
| Edit a token's name and Cache TTL (300 s, then No Cache); the value is kept | UI + CDN redirect `Cache-Control` | ✅ `space/tokens` |
| Token Form: a name under 3 characters is refused (Save stays disabled); a valid name saves | UI + API | ✅ `space/token-validation` |
| Danger zone: delete all translations; published ones stay until the next publish, contents stay | UI + API + CDN | ✅ `space/danger-zone` |
| Firebase import | Needs a Firebase fixture project | ➖ |

### 6. Translations

Every test uses a space with **English (default), German and Romanian** and follows **pre-check → action → post-check**
(list, detail panel, after a reload, API, and the CDN where publishing matters). Machine translation uses the server's
stub provider, so translated values are exact (`Hello : en -> de`). Specs in `tests/translations/`.

| Scenario | How | Status |
|---|---|---|
| **Add** a key with value, description, labels | UI + API | ✅ `translations/add` @smoke |
| Add with "Translate other locales": German and Romanian machine-translated | UI + API | ✅ `translations/add` |
| Add refuses an existing key, also in other letter case | UI + API | ✅ `translations/add` |
| Add refuses invalid keys (1 character, leading digit, trailing dot, space, non-ASCII); cancel creates nothing | UI + API | ✅ `translations/add` |
| **Edit** the value in English, German and Romanian; the list shows the filter's language | UI + API | ✅ `translations/edit` |
| Save disabled until the value changes | UI | ✅ `translations/edit` |
| Rename a key (same id, all values kept); renaming to an existing key (any case) refused | UI + API | ✅ `translations/edit` |
| Edit description and labels | UI + API | ✅ `translations/edit` |
| An edit reaches the CDN only after Publish (de, ro, en) | UI + CDN | ✅ `translations/edit` @smoke |
| **Delete** one key in all locales, the others stay, gone from the CDN after Publish; cancel keeps it | UI + API + CDN | ✅ `translations/delete` @smoke |
| **Labels**: a single label; add and remove in Edit; duplicates, spaces and 1-character labels refused | UI + API | ✅ `translations/labels` |
| Filter by label, by two labels (any of them), Reset | UI | ✅ `translations/labels` |
| **Language**: the list shows the chosen language's values | UI | ✅ `translations/search` |
| Search keys; search values in the chosen language only (German, Romanian words) | UI | ✅ `translations/search` |
| Status filter: translated / partially over all locales; untranslated in Romanian, in German | UI | ✅ `translations/search` |
| Search + label + status combined | UI | ✅ `translations/search` |
| **Translate** one value into German and Romanian (saved only with Save); from another source; not into itself | UI + API | ✅ `translations/translate` |
| "Translate Locale" fills only missing values; nothing left; with overwrite replaces all; the toast says how many | UI + API | ✅ `translations/translate` |
| Changed placeholders: a warning in the editor while typing, Save still works; after "Translate Locale" the texts to check in the header, each a link that opens it in that locale, from another page too; a link opens the exact key, not one that differs only in letter case | UI + API | ✅ `translations/translate` |
| A long "Translate Locale" (10,000 keys, `translations_large`): progress in the header, not started twice, goes on while another page is open; Cancel ends it with the number saved, and exactly those stay | UI + API | ✅ `translations/translate` |
| **List view**: key and value per row, opening a key, 120 keys in the virtual list, live updates | UI + API | ✅ `translations/views` |
| **Tree view**: groups by dots, expand / collapse, selection shown, a key that is also a group opened by its name (its arrow only opens and closes), the first key shown is selected (not one in a closed group), a selected key outside the search stays open with a note, search filters the tree, layout kept after reload | UI | ✅ `translations/views` |
| **Export** one locale as flat JSON: downloads at once, its draft values; the dialog counts the keys without a text and includes them as empty texts, or not | UI + download + API | ✅ `translations/import-export` |
| Export as nested JSON: the dialog names the key a nested file leaves out (`nav` next to `nav.home`); the file imports into another locale as it is | UI + download + API | ✅ `translations/import-export` |
| **Import** a JSON into one locale (`ro.json` picks Romanian): the review lists Changed (old and new value), New text, New key (a typo shows) and Unchanged; Cancel saves nothing; Import saves exactly that, other locales and keys untouched | UI + API | ✅ `translations/import-export` |
| A translator fills in some of the missing texts of an export: the import saves those, and leaves out the ones still empty | UI + download + API | ✅ `translations/import-export` |
| A lost or misspelt placeholder (`{amount}`, `{{name}}`): a warning, the row first in its list, and the import still works | UI + API | ✅ `translations/import-export` |
| A file dropped on the dialog, and a second one beside the first drop area: taken, not opened by the browser | UI + API | ✅ `translations/import-export` |
| Import without "Replace existing values": only the new values are saved, and the review strikes through the file's text instead of the old one | UI + API | ✅ `translations/import-export` |
| A file with mistakes (an invalid key, a value that is no text): all of them listed, Import disabled, nothing written; a corrected one chosen with Change is imported | UI + API | ✅ `translations/import-export` |
| Nothing to import: a file that changes nothing, of another type (a `.localess.zip` too), over 5 MB (the message names the CLI), or without a locale (the dialog asks for it) | UI + API | ✅ `translations/import-export` |
| 10,000 keys (`translations_large`) exported, changed and imported again in one go; the review loads more as it is scrolled | UI + download + API | ✅ `translations/import-export` |
| Import and Export for developers and up: an editor's More menu has Translate Locale only | UI | ✅ `translations/import-export` |

**At scale** (`translations/large-space`): a prepared space from the test template "Translations (large)": English,
German, French, 10,000 generated keys, nothing published (`support/large-translations.ts`).

| Scenario | How | Status |
|---|---|---|
| A new space: published refused in every locale (404), the draft (a temporary token) has the generated values | CDN + API | ✅ `translations/large-space` |
| Search a German value in German finds its page's 10 keys; in English, none | UI | ✅ `translations/large-space` |
| Filter by label (`cta`), by status (Untranslated, Partially Translated, Translated) over the template's gaps | UI | ✅ `translations/large-space` |
| Tree of 10,000 keys: 20 sections at the top; a search opens section → page → its 10 keys; collapse | UI | ✅ `translations/large-space` |
| Add, edit (German) and remove one key among 10,000: UI, after a reload, API | UI + API | ✅ `translations/large-space` |
| One English change: the draft has it, the published version not until Publish | UI + CDN | ✅ `translations/large-space` |

### 7. Schemas

Pre-check → action → post-check (the list, the editor after a reload, the App API, and the **content editor**, where a
schema's effect shows). Specs in `tests/schemas/`.

| Scenario | How | Status |
|---|---|---|
| **Create** a Root, a Node and an Enum schema; each opens its editor | UI + API | ✅ `schemas/create` @smoke |
| The ID follows the display name until edited; Normalize ID | UI + API | ✅ `schemas/create` |
| An existing ID refused | UI + API | ✅ `schemas/create` |
| An ID taking the type name of another schema refused, in any case (`HeroCard`, `herocard` next to `hero-card`) | UI + API | ✅ `schemas/create` |
| Reserved (names starting with `Localess`) and invalid IDs refused; cancel creates nothing | UI + API | ✅ `schemas/create` |
| **Fields**: added as Text, in order, stored only on Save | UI + API | ✅ `schemas/fields` @smoke |
| Edit a field (kind, display name, required, translatable, description): the content editor shows the label, a number input, the required rule, German only for the translatable field | UI + API + content editor | ✅ `schemas/fields` |
| Invalid field names refused (uppercase start, 1 character, `_id`, a duplicate, `_i18n_`, leading digit) | UI | ✅ `schemas/fields` |
| Delete a field; the content editor no longer shows it | UI + API + content editor | ✅ `schemas/fields` |
| A field deleted and a node taken off a list that documents hold: Save asks first, naming the documents (not a field no document fills); Cancel keeps the unsaved change and stores nothing, Save Anyway stores it; the CDN loses it at the next publish, the draft keeps it | UI + API + CDN | ✅ `schemas/losses` |
| Deleting a field no document fills asks nothing | UI + API | ✅ `schemas/losses` |
| An enum value deleted that a document has chosen: Save asks, naming the document (not for a value nobody chose); Cancel stores nothing, Save Anyway stores it; the CDN loses it at the next publish, the draft keeps it | UI + API + CDN | ✅ `schemas/losses` |
| Mark as Deprecated, in the question about a deleted field or enum value: it is back where it was, deprecated, and saved with the other changes without another question; the CDN keeps it | UI + API + CDN | ✅ `schemas/losses` |
| A text field that becomes a number: Save says the value no longer fits its field, and to deprecate it and add a new one instead (Cancel has the focus); saved anyway, the CDN still serves the text | UI + API + CDN | ✅ `schemas/losses` |
| Translatable is turned off: Save says the translations stay in a draft only until its next save; a document saved then has none left. Turned on again, Save names only the document that still has old ones (Cancel stores nothing), and the CDN serves them after the next publish | UI + API + CDN | ✅ `schemas/losses` |
| A required field is deprecated with a message: Required goes off, disabled, with the reason, and comes back when Deprecated is taken back before Save; Save asks nothing and stores no `required`, its row shows the documents left, the CDN still serves it; the content editor shows the message, hides it in a document without a value (Show) and saves without it; once emptied it "can be deleted", without a question | UI + API + CDN | ✅ `schemas/deprecated` |
| A deprecated switch is emptied with Remove Value (off is a value too), a deprecated block list offers no new blocks or copies and its blocks can be deleted | UI + API | ✅ `schemas/deprecated` |
| An enum value is deprecated with a message: its row shows the documents left, the CDN still serves it; a document without it sees it last, disabled, with the message; the one that has it says what to choose instead; once nobody has it, it is deleted without a question | UI + API + CDN | ✅ `schemas/deprecated` |
| A deprecated root schema: the list counts its documents, Add Document lists it last, disabled, with the message, and the row has no Clone (409 from the server); its document says so, and is edited and published; without documents it can be deleted | UI + API | ✅ `schemas/deprecated` |
| A deprecated node: the list says what still blocks deleting it (documents, fields); its block has the badge, the message and no Clone, Add Schema lists it last, disabled, with the message; it can be edited and deleted | UI + API | ✅ `schemas/deprecated` |
| A deprecated enum is listed last and disabled as the source of another field; the one that uses it says what to use instead; the list counts that field | UI + API | ✅ `schemas/deprecated` |
| A required field that allows only deprecated blocks: the document is saved without one, and the schema editor says Required does not apply; Add Schema still opens and says what to use instead, with the keyboard too (Escape closes it); the schema picker offers one only to the field that names it already | UI | ✅ `schemas/deprecated` |
| Reorder fields by drag and drop; the content editor follows | UI + API + content editor | ✅ `schemas/fields` |
| Leaving with unsaved changes asks first; Save keeps them | UI + API | ✅ `schemas/fields` |
| Unsaved changes survive a colleague saving another schema | UI + API | ✅ `schemas/fields` |
| **Settings**: display name, description, preview field; the list shows them | UI + API | ✅ `schemas/settings` @smoke |
| Labels added and removed; duplicates, spaces, 1 character refused | UI + API | ✅ `schemas/settings` |
| **References**: an Option field from an Enum; the content editor offers its values and stores the choice | UI + API + content editor | ✅ `schemas/references` |
| A Schemas field allowing a Node; the content editor adds that block | UI + API + content editor | ✅ `schemas/references` |
| A Root as a block or as an option source refused by the server | API | ✅ `schemas/references` |
| Only Enum schemas offered as an option source | UI | ✅ `schemas/references` |
| **Enum values**: add, edit, delete, reorder | UI + API | ✅ `schemas/enum` @smoke |
| An existing value name refused; a value with spaces blocks Save until fixed | UI + API | ✅ `schemas/enum` |
| **Edit ID** of an unused schema (same id); an existing ID refused | UI + API | ✅ `schemas/rename-delete` |
| A schema another schema uses: Edit ID and Delete name the field and change nothing, the server refuses (409, says where) | UI + API | ✅ `schemas/rename-delete` |
| A schema only contents use: Delete and Edit ID explain why not; Mark as Deprecated in the dialog marks it and changes nothing else; then the dialog has nothing more to offer | UI + API | ✅ `schemas/rename-delete` |
| A schema no field allows any more, whose blocks a document holds: Delete and Edit ID name the document, the server refuses (409); deleted once the block is removed in the editor | UI + API | ✅ `schemas/rename-delete` |
| **Delete** an unused schema; cancel keeps it | UI + API | ✅ `schemas/rename-delete` @smoke |
| **List**: search by name, filter by one or another label, Reset | UI | ✅ `schemas/list` |
| Field kind settings (min/max length and value, min/max values) and their content validation | UI + content editor | ✅ `contents/validation` |
| Min and Max Values of a list, Earliest and Latest of a date: stored and shown in the field's row; impossible ones disable Save; a Date and Time field edited keeps its kind, its limits and Translatable; a changed kind shows the limits it stores | UI + API | ✅ `schemas/fields` |
| A field's kind changed with the keyboard: the panel shows the settings of the new kind, and Save stores what is typed there | UI + API | ✅ `schemas/fields` |
| **Code and editor are in sync**: a field of every kind, a node and an enum with deprecated values, pushed from code; each field opened, texts and Deprecated set and taken back, saved; the export is what was pushed, and the same push changes nothing | UI + Management API | ✅ `schemas/round-trip` |
| For developers and up: an editor does not get the Schemas screen | UI | ✅ `schemas/list` |
| Schema (One) field, Reference / Link / Asset fields in the content editor | UI + content editor | ✅ `contents/blocks`, `contents/fields-relations` |

### 8. Contents

Pre-check → action → post-check (the list or the form, after a reload, the App API, and the **CDN API**, what a site
receives). Specs in `tests/contents/`.

| Scenario | How | Status |
|---|---|---|
| **Folders** three levels deep; the breadcrumb back to each level | UI + API | ✅ `contents/tree` |
| Opening a folder or going back: one read of its page, none for the folder left nor cancelled | UI (requests) | ✅ `contents/tree` |
| **Search** in the folder (name or slug); **Scope: Including subfolders**: every match under it, each row with its path; back to the folder | UI | ✅ `contents/tree` |
| A document in the open folder; only Root schemas offered; slug from the name | UI + API | ✅ `contents/tree` @smoke |
| Slugs: taken in the folder refused (dialog and 409), fine in another; invalid or over 200 characters refused, Normalize; one made from a longer name is cut; a year (`2024`) created and edited | UI + API | ✅ `contents/tree` |
| A folder with a one-letter name (`A`) created and renamed | UI + API | ✅ `contents/tree` |
| Rename a folder's and a document's slug: the new CDN paths, the old ones 404 | UI + API + CDN | ✅ `contents/tree` |
| Move a document, and a folder with its contents; a folder into itself refused | UI + API | ✅ `contents/tree` |
| Move: picked in the folder tree; a folder with folders under it is a target; where the item is marked (current), Move disabled until another | UI + API | ✅ `contents/tree` |
| A narrow window (400 px): the table keeps the name and the Actions menu (Schema, Updated At step aside); the editor's toolbar wraps, Save and Publish on screen | UI | ✅ `contents/narrow` |
| Clone: a suffixed copy with the data, never published | UI + API + CDN | ✅ `contents/tree` |
| Delete a document, a folder with everything in it (CDN 404); cancel | UI + API + CDN | ✅ `contents/tree` |
| Delete a folder three levels deep with a document at every level: gone from the list, the API, the CDN (published and draft) and both `/links` lists; the sibling tree stays | UI + API + CDN | ✅ `contents/tree` |
| Nothing left behind after a nested delete: no child rows, snapshots or `/links` entries of gone contents; the cascades exist | Server test (database) | ➖ `apps/server/test/nested-delete.test.ts` |
| Copy Slug / Copy Full Slug (clipboard) | UI | ✅ `contents/tree` |
| Publish / unpublish a folder: its documents on and off the CDN | UI + CDN | ✅ `contents/tree` |
| **Lifecycle**: Not published → Published → Draft; public sees the published version, preview the draft | UI + CDN | ✅ `contents/documents` @smoke |
| Unpublish: CDN 404, the draft kept | UI + API + CDN | ✅ `contents/documents` |
| Ctrl+S; leaving with unsaved changes asks; a reload shows what was saved | UI + API | ✅ `contents/documents` |
| **Form**: Text, Text Area, Number, Color, Date, Date and Time, Boolean (input types, stored types, CDN) | UI + API + CDN | ✅ `contents/fields-basic` @smoke |
| Rich Text (bold, a list: TipTap JSON) and Markdown (source) | UI + API + CDN | ✅ `contents/fields-basic` |
| Images of the asset library, tables and line breaks in the Rich Text and the visual Markdown editor | UI + API + CDN | ✅ `contents/fields-editors` |
| Option (one value) and Options (a list) from an Enum | UI + API + CDN | ✅ `contents/fields-relations` |
| Link to a URL (new tab) and to a document; `resolveLink` | UI + API + CDN | ✅ `contents/fields-relations` |
| Reference and References in the picker; `resolveReference`; removing one | UI + API + CDN | ✅ `contents/fields-relations` |
| Asset and Assets in the picker; `resolveAsset`; the asset's usage | UI + API + CDN | ✅ `contents/fields-relations` |
| Schema field: one block, edited in its own view, back by the breadcrumb | UI + API | ✅ `contents/blocks` |
| Schemas field: add at the end and above, clone, delete, drag to reorder; order stored and on the CDN | UI + API + CDN | ✅ `contents/blocks` @smoke |
| **Validation**: required fields of several kinds block Save, listed under Errors | UI + API | ✅ `contents/validation` @smoke |
| Min/max length, min/max value (0 included), min/max number of options | UI + API | ✅ `contents/validation` |
| Earliest and latest dates: the input's `min`/`max`, a typed date outside them refused (Date, Date and Time), the limits themselves saved | UI + API | ✅ `contents/validation` |
| A Schemas field with limits: "0 of 3" while it is empty, "1 of 3, at least 2", too few refused; at the maximum Add and Clone are disabled and say why; a deleted block makes room | UI + API | ✅ `contents/blocks` |
| References and Assets with limits: the picker says how many more and takes no more; too few refused; a document deleted elsewhere no longer counts | UI + API | ✅ `contents/fields-relations` |
| An error in another locale found on Save | UI | ✅ `contents/validation` |
| An item of the Errors list opens its locale, its block (any depth) and its field: text, rich text, asset | UI | ✅ `contents/validation` |
| **Locales** (en / de / ro): translatable per locale, shared read-only elsewhere; CDN per locale with fallback | UI + API + CDN | ✅ `contents/locales` @smoke |
| Translate one field from its menu (stub) | UI + API | ✅ `contents/locales` |
| Translate Locale for the whole document, block fields included | UI + API | ✅ `contents/locales` |
| Translate Locale in a document: texts by hand kept, replaced with overwrite, a number never touched; nothing stored before Save; the message when nothing is missing | UI + API | ✅ `contents/locales` |
| **Delivery**: CDN `/links` (published, draft, per folder and kind) | API | ✅ `contents/delivery` |
| `content.published` webhook with id and full slug | UI + webhook receiver | ✅ `contents/delivery` |
| Live updates in the list | UI + API | ✅ `contents/delivery` |
| Draft / Published JSON open the CDN with the user's temporary token (`tmp_…`), the same for both, `no-store`, never listed under Access Tokens (expiry and renewal: the server's tests) | UI (popup) + CDN + API | ✅ `contents/delivery` |
| A link opened by an editor needs no session, is refused by the Management API, and ends when the editor's account is deleted | UI (popup) + CDN | ✅ `contents/delivery` |
| **Visual Editor**: the environment URL per document and locale | UI + a local site | ✅ `contents/visual-editor` |
| A synced page follows typing live; a click on it focuses the field | UI + a local site with `sync-v1.js` | ✅ `contents/visual-editor` @smoke |
| A link, a reference and an image picked in the form resolve on the page before a save; one request per pick, none for typing | UI + a local site showing the lists sent with each edit | ✅ `contents/visual-editor` |
| Visual Editor: block toolbar on the page (move, duplicate, delete with a second click), hover highlight both ways | UI + a local site rendering the blocks | ✅ `contents/visual-editor` |
| Visual Editor for a viewer: a block selected on the page opens to read, with no toolbar on it | UI + a local site rendering the blocks | ✅ `contents/visual-editor` |
| Visual Editor of a site without locales in its URLs (`{slug}` alone): one page for every locale, showing the text of the one edited | UI + a local site | ✅ `contents/visual-editor` |
| Visual Editor without an environment: who cannot open Settings is told to ask a Space Admin | UI | ✅ `contents/visual-editor` |
| Asset / Assets file type: set in the schema editor, the picker offers only those files | UI (schema editor → content editor picker), API | ✅ `contents/fields-relations` |
| Reference / References Path filter | UI | ⬜ to write (unit tests cover the dialog: [reference-path-filter.md](../../docs/roadmap/reference-path-filter.md)) |
| Stale values: a reference, link or asset to something deleted, a block of an unlisted or deleted schema, a removed option value — flagged with Remove, kept on Save with a warning, a required one blocks Save; a deleted schema's block opens read-only | UI + API + CDN | ✅ `contents/stale-values` |

**At scale** (`contents/template-large`): the test template "Contents (large)", 2,000 documents and 67 folders —
`Archive` (1,000), `Blog/<year>/<month>` (16 posts each), 40 pages at the root; English only, nothing published
(`support/contents-large.ts`). Timings recorded on the development machine (5 runs, in parallel with other tests).

| Scenario | How | Status |
|---|---|---|
| Paging a folder of 1,000 documents: 50 pages, next, last; 100 per page keeps the last page open (`Page 10 of 10`) | UI | ✅ `contents/template-large` |
| Sorting a folder of 1,000 documents by name, both ways (by name ascending to start; sorted on the server) | UI | ✅ `contents/template-large` |
| Three levels deep: a month holds its 16 posts; the breadcrumb leads back | UI | ✅ `contents/template-large` |
| Publish, then unpublish a folder of 192 documents (`Blog/2024`): the published `/links` lists them, then none, and its 12 month folders throughout; drafts stay. Publish 2.2–2.7 s, unpublish 1.2–1.5 s | UI + CDN | ✅ `contents/template-large` |
| `/links` with 2,067 entries; `kind` and `parentSlug` + `excludeChildren` filters | CDN | ✅ `contents/template-large` |
| The references picker: a document from page 50 of a 1,000-document folder; saved and delivered (draft CDN) | UI + API + CDN | ✅ `contents/template-large` |
| The Link field's document list with 2,000 documents (all rendered): opens in 1.3–1.9 s; typing finds one; saved | UI + API | ✅ `contents/template-large` |

**With the prepared space** (`contents/template-fields`): the test template "Contents (all fields)", every field kind in
English, German and French, files and reference targets, nothing published (`support/contents-fields.ts`).

| Scenario | How | Status |
|---|---|---|
| A new space: every document's draft follows the rule in each locale (plain: the same value; translated: its own); nothing published (404) | CDN + API | ✅ `contents/template-fields` |
| Not translatable: in German and French every plain field is read-only, the block title too; editable in English | UI | ✅ `contents/template-fields` |
| Translatable: a German change (text, number, option) stays in German; English and French unchanged | UI + API + CDN | ✅ `contents/template-fields` |
| Nested five levels: an edit at level 5 in German reaches the API and the German draft; other levels and locales unchanged | UI + API + CDN | ✅ `contents/template-fields` |
| Publish, then Unpublish: published equals the draft in every locale and is in `/links`; after Unpublish 404 and gone from `/links`, the draft stays | UI + CDN | ✅ `contents/template-fields` |
| Create a document with all 18 fields filled; the image-only picker hides the text file | UI + API + CDN | ✅ `contents/template-fields` |

### 9. Assets

Pre-check → action → post-check (the list, the breadcrumb, after a reload, the App API, the CDN API). Specs in
`tests/assets/`. Names may repeat in a folder; a duplicate check is a roadmap to-do
([docs/roadmap/asset-names.md](../../docs/roadmap/asset-names.md), N2): the test marked "roadmap check" pins today's
behaviour.

| Scenario | How | Status |
|---|---|---|
| **Upload** an image: type and size listed, name + extension stored, original bytes on the CDN | UI + API + CDN | ✅ `assets/upload` @smoke |
| Upload several files of different types (PNG, PDF, text); the PDF downloads as an attachment | UI + API + CDN | ✅ `assets/upload` |
| Upload by drag and drop | UI + API | ✅ `assets/upload` |
| Upload from a link (the browser downloads it; the link answered by the test) | UI + API + CDN | ✅ `assets/upload` |
| Upload into the open folder only | UI + API | ✅ `assets/upload` |
| Upload a name the folder has: both kept | UI + API | ✅ `assets/upload` (roadmap N2) |
| Upload a file with a name of 300 characters: cut to 250, and it can be edited | UI + API | ✅ `assets/upload` |
| **Create folder**, a folder inside it, the breadcrumb back | UI + API | ✅ `assets/folders` @smoke |
| Opening a folder or going back: one read of its page, none for the folder left nor cancelled | UI (requests) | ✅ `assets/folders` |
| A name the folder has (folder or file) accepted: duplicates are allowed (the list is paged) | UI + API | ✅ `assets/folders` (roadmap N2) |
| An empty name or one of spaces only refused; cancel creates nothing | UI + API | ✅ `assets/folders` |
| **Rename** a file: extension kept, same id, the download uses the new name | UI + API + CDN | ✅ `assets/rename` @smoke |
| Alt text of an image | UI + API | ✅ `assets/rename` |
| Rename a folder; its files stay inside | UI + API | ✅ `assets/rename` |
| A name another asset in the folder has accepted (another extension, a folder's); cancel keeps the name | UI + API | ✅ `assets/rename` (roadmap N2) |
| A file with a one-letter name, or with spaces around it, takes an alt text without a new name; the spaces go on Save | UI + API | ✅ `assets/rename` |
| A folder's name: up to 250 characters, a long one can be edited | UI + API | ✅ `assets/rename` |
| **Delete** a file: gone from the list, the API, the CDN (404) | UI + API + CDN | ✅ `assets/delete` @smoke |
| Delete a folder with a subfolder and files: all gone, the file outside stays | UI + API + CDN | ✅ `assets/delete` |
| Delete a folder three levels deep with a file at every level: originals and thumbnails 404, the sibling folder stays | UI + API + CDN | ✅ `assets/delete` |
| Nothing left behind after a nested delete: no child rows, no stored files (originals, renditions), no queued deletions | Server test (database, storage) | ➖ `apps/server/test/nested-delete.test.ts` |
| A file in use is not deleted: the dialog names the document; still refused once only the published version uses it, deleted after the next publish | UI + API + CDN | ✅ `assets/delete` |
| A folder with a file in use is not deleted: the dialog names the file, where it is and the document; deleted once the file is moved out | UI + API + CDN | ✅ `assets/delete` |
| Cancel keeps the file | UI + CDN | ✅ `assets/delete` |
| **Replace…** from a refused delete: only images offered for an image, not the file itself; every document has the new file, the published one online at once, its other edits unpublished; the old file is deleted | UI + API + CDN | ✅ `assets/replace` |
| Replace from the row menu: cancel changes nothing, the file stays; a file no document uses has nothing to replace | UI + API | ✅ `assets/replace` |
| A folder with a file in use: the file is replaced from the dialog, then the folder's delete is asked for | UI + API | ✅ `assets/replace` |
| A document open while its file was replaced and deleted: Save is refused, naming the field; saved once the file is taken out | UI + API | ✅ `assets/replace` |
| Replace: every place a file is named, alt texts, refusals, roles, webhooks, all or nothing, 205 documents, a save at the same time | Server and shared tests | ➖ `apps/server/test/asset-replace.test.ts`, `packages/shared/src/content-assets.test.ts` |
| Move a file into a folder and back (same id, URL works); move a folder with its subtree | UI + API + CDN | ✅ `assets/move` |
| Move: the dialog's folder tree marks where the item is and leaves out the folder itself and what is under it; the API refuses a cycle (400) | UI + API | ✅ `assets/move` |
| A narrow window (400 px): the table keeps the name and Actions, the toolbar its buttons, the grid two cards a row with all their buttons; the picker its Upload and Add, an Asset field its Delete | UI | ✅ `assets/narrow` |
| Moving onto a name the folder has gives two | UI + API | ✅ `assets/move` (roadmap N2) |
| **Search** the folder, or with *Including subfolders* everything under it, each row and card showing where it is; back to the folder | UI | ✅ `assets/search` |
| The picker: search and scope, the field's file type kept, the selection kept across folders | UI | ✅ `assets/search` |
| Grid layout: a card per item with its actions, remembered after a reload; a folder card opens it | UI | ✅ `assets/views` |
| Image preview from a row or a card (name, size, dimensions); other files open none | UI | ✅ `assets/views` |
| Too large an upload (413): the reason in a toast, nothing stored | UI on the `limits` server (`LOCALESS_UPLOAD_MAX_MB=1`), API | ✅ `limits/limits` |
| Unsplash picker | Needs an API key | ➖ |

**At scale** (`assets/template-large`): the test template "Assets (large)", 1,000 files in `Bulk` (every 10th a PNG,
text file N is N bytes), `Nested/Deep`, `Empty`, a `Gallery` document (`support/assets-large.ts`).

| Scenario | How | Status |
|---|---|---|
| Paging 1,000 files: 20 per page (50 pages), next, last, first; 100 per page (10 pages) | UI | ✅ `assets/template-large` |
| Sorting by name (both ways), size (smallest / largest first), type (images grouped) | UI | ✅ `assets/template-large` |
| Grid layout pages the same way | UI | ✅ `assets/template-large` |
| Navigation `Nested/Deep` and back by the breadcrumb; `Empty` shows the empty state | UI | ✅ `assets/template-large` |
| The picker at 1,000 files: an image-only field offers the 100 images (5 pages), an any-file field all 1,000; picking two saves them | UI + API | ✅ `assets/template-large` |
| Uploading into the big folder: 1,001 files, the new one first by name | UI + API | ✅ `assets/template-large` |

### 10. Dashboard, navigation, webhooks

| Scenario | How | Status |
|---|---|---|
| Dashboard counts and per-locale progress | UI | ✅ `space/dashboard` @smoke |
| Every page of a space opens without errors | UI | ✅ `space/navigation` @smoke |
| Webhooks: create in the UI; it receives its event | UI + API + receiver | ✅ `space/webhooks` |
| Webhooks: edit name, URL and events; deliveries go to the new URL only | UI + API + receiver | ✅ `space/webhooks` |
| Webhooks: disable (no delivery), enable again; delete (no delivery) | UI + API + receiver | ✅ `space/webhooks` |
| Webhooks: a failed delivery is logged with status code, error type and URL | UI + receiver answering 500 | ✅ `space/webhooks` |
| Webhooks: a failed event sent again from its log: still failing (503 in the message), then delivered with the same id once the receiver works | UI + API + receiver answering 503, then 200 | ✅ `space/webhooks` |
| Webhooks: signed delivery on publish (verified with the `standardwebhooks` library), logged | API + local receiver + UI | ✅ `space/webhooks` @smoke |
| Webhooks: added signed, the secret shown once; regenerated (the old one stops); signing turned off (no signature) | UI + API + receiver | ✅ `space/webhooks` |
| Webhooks: a custom header (Authorization) sent with every delivery, its value never answered nor in the form; kept on edit, removed | UI + API + receiver | ✅ `space/webhooks` |
| Webhooks: the URL's query (`?key=`) delivered, but masked in the list, the webhook page, the log and the form; kept on edit | UI + API + receiver | ✅ `space/webhooks` |
| Webhooks: the list a page at a time (22 webhooks), the Status filter and the URL search on the server | UI + API | ✅ `space/webhooks` |
| Webhooks: a webhook's logs a page at a time (25 deliveries), the Status filter and the id search on the server | UI + receiver | ✅ `space/webhooks` |
| Webhooks: content events carry id and full slug | API + receiver | ✅ `contents/delivery` |

### 11. CDN and Management APIs

| Scenario | How | Status |
|---|---|---|
| Translations: published only, default-locale fallback | API | ✅ `api/cdn-translations` @smoke |
| Translations: draft needs a preview token | API | ✅ `api/cdn-translations` |
| Missing, wrong, management or foreign token refused | API | ✅ `api/cdn-translations` |
| Contents by id and full slug; unpublished 404 | API | ✅ `api/cdn-contents` @smoke |
| Contents draft only for preview tokens | API | ✅ `api/cdn-contents` |
| Assets: an uploaded file's original bytes, as a download, and a transformed image; an unknown asset 404 | API | ✅ `api/cdn-assets` @smoke |
| `cv` redirect and cache headers (per-token TTL) | API (`maxRedirects: 0`) | ✅ `space/tokens` |
| Members, as a space admin of this space only: add by email, change the role, remove; the user's access follows at once | UI + API + the user's session | ✅ `space/members` @smoke |
| Members: an email nobody has, and a user who has a space role already, are refused in the dialog | UI + API | ✅ `space/members` |
| Members: a global role is listed and stays; a higher space role is given on top and taken away; no buttons for a global Space Admin | UI + API | ✅ `space/members` |
| Members: a user an admin deletes goes from the open list without a reload | UI + API | ✅ `space/members` |
| Members: a space admin who removes themself leaves the space | UI | ✅ `space/members` |
| Members: a space admin who lowers their own role leaves the settings for the dashboard, with no error from the list that reloads | UI + API | ✅ `space/members` |
| Members: removing or lowering a Space Admin names the management tokens they created, the toast leads to Access Tokens; nothing for an editor | UI + API | ✅ `space/members` |
| A publish moves `cv` (translations, contents by id and slug); an edit alone doesn't; the old `cv` is redirected, never served; the versioned 200 is cached a week, without ETag | API (`maxRedirects: 0`) | ✅ `api/cdn-caching` @smoke |
| A page read with `resolve*` shows a referenced document published again or taken down, a linked page's new address and an image's new alt text without being published itself; the old `cv` is redirected | API | ✅ `api/cdn-caching` |
| Drafts: an edit moves the draft `cv` only; drafts are cached like published versions; a TTL-0 token's redirects are `no-cache`, drafts too | API | ✅ `api/cdn-caching` |
| 404 caching: an unpublished document 10 minutes; translations never published: no `Cache-Control` | API | ✅ `api/cdn-caching` |
| Assets: a year with an ETag (`-orig` for the file, another for a rendition), 304 on `If-None-Match`; a bad parameter 400 (an hour); an unknown asset 404 (a week) | API | ✅ `api/cdn-caching` |
| `/links`, `resolveReference`, `resolveLink` | API | ✅ `contents/delivery`, `contents/fields-relations` |
| Management: read space, push translations | API | ✅ `api/management` @smoke |
| Management: missing, public or foreign token refused | API | ✅ `api/management` |
| Management: schema export; push creates and updates (created / updated / unchanged), keeps the schemas it leaves out | API + App API | ✅ `api/management-schemas` |
| Management: `left-out` says what uses the schemas a push does not have; a push with `deleteUnused` deletes the unused ones and keeps one a document is made from | API + App API | ✅ `api/management-schemas` |
| Management: `losses` and `deprecated`, a push refused until its losses are accepted, 426 for a CLI before 5.4.0 | Server tests | ➖ `apps/server/test/manage-api.test.ts`, `schema-losses.test.ts`, `schema-deprecations.test.ts` |
| Management: an invalid push (the pre-5.0.0 `type` / `dryRun` body included) is refused and stores nothing; OpenAPI document of the space's schemas | API | ✅ `api/management-schemas` |

### 12. Cross-cutting

| Scenario | How | Status |
|---|---|---|
| No uncaught or reported errors on any page under test | `page` fixture | ✅ |
| Accessibility scan of the sign-in page, a space's pages, admin and profile | `@axe-core/playwright`, WCAG 2 A / AA, fails on serious / critical | ✅ `a11y/pages` |
| Accessibility scan of dialogs (each has a name, then scanned on its own): Add Translation, Translations Import (the review, a file with problems) and Export, Add Document / Folder, Create new Schema, asset folder and file dialogs, image preview, Token Form and the token secret, Add Locale, Add Member, Remove Member with the token reminder, a confirmation, Edit Environment, Edit Webhook, the webhook signing secret, User Invite / Edit (with a space role), Create / Edit Space, the Me dialogs | `a11y/pages`, axe `include('[role="dialog"]')` | ✅ `a11y/pages` |
| Accessibility scan of the Visual Editor (not the customer site in it), a webhook's page, Danger Zone, Forgot password and the reset-link page | `a11y/pages` | ✅ `a11y/pages` |
| Cancelling a destructive confirmation changes nothing: Delete All Translations, Regenerate / Delete Token, Delete Locale, Change Default Locale, Delete Environment, Delete Webhook, Disable User, Delete Folder (contents, assets), Unpublish Document | UI (Cancel) → reload, API equal to the pre-check (and the CDN) | ✅ `confirmations/cancel` |
| Cancelling a form dialog saves nothing: Token Edit, Webhook Edit, Edit Environment, Add Locale, User Edit, Update Email, Edit Translation | UI → reload, API | ✅ `confirmations/cancel` |
| An open row menu stays open while someone else changes another row, or the row itself (its new data shows, the menu's options follow, the row may move), and closes when the row is deleted: Contents, Assets, Schemas, Locales, Visual Editor, Webhooks, Users | API change → UI | ✅ `lists/row-menus` |
| Firefox and WebKit | Extra Playwright projects, nightly | ⬜ |
| Visual regression of key pages | `toHaveScreenshot`, fixed data, one OS | ⬜ |
| Dark theme renders | UI: theme switch + screenshot | ⬜ |

## Findings

Bugs the suite found while it was written. Each fix has a unit test, and the e2e test that found it stays as the
regression test.

| Bug | Fix |
|---|---|
| A document with an empty Reference, Asset or Link field could not be saved (the empty value was sent as a `null` id: 400), and after a failed save, publish or unpublish the editor's button kept spinning | `extractReferences` skips empty values; the editor stops its spinners on an error too (found by `contents/template-large`; regression test in `contents/fields-relations`) |
| Text typed for a second locale was saved over the default locale, and unsaved text was discarded, whenever live data refreshed | Translation detail follows its inputs by value (locale id, stored value), not object identity |
| The open content/asset folder jumped back to the root whenever any space changed (new documents landed in the root) | The live space list keeps the folders while the same space stays selected |
| A space name being typed in Settings → General was overwritten by live updates (and Save sent the old name) | Only an untouched form follows live updates |
| A never-saved document opened by deep link showed an editor without fields | New document data takes its schema from the document, not the (maybe not yet loaded) schema list |
| Deep links in a browser with only the session cookie landed on the welcome page | `authGuard` waits for the session check instead of a flag cached in localStorage |
| A page opened or reloaded while the server restarted (no answer, a proxy's 502/503) landed on the login page, as if signed out | Only a 401 signs out; other failures of the session check are retried, with a message on the loading screen |
| Translators got "Lost connection…" toasts and endless 403 retries for documents and schemas | `SpaceStore` only listens to what the user may read |
| Every role but developers saw Draft / Published JSON and Links items that always failed ("Tokens could not be loaded": the tokens endpoint is for developers) | The items are shown to developers only; an empty More menu is hidden |
| An install without internet access (or a GitHub rate limit) threw an uncaught error on every page | The release check handled its error; the check itself was removed in 5.1.0 |
| The webhook detail page threw NG0951 and never paginated its logs | The paginator query is optional and wired when it appears |
| Translation labels: the label rules were applied to the list, not each label: a single label made Save disabled (no message), while duplicates, labels with spaces and 1-character labels were accepted | Each label is checked when it is entered, with the reason shown; the list only keeps the server's limit (Add and Edit dialogs) |
| Tree view of translations never showed the selected key (and never the saving spinner): it was given the translation's id, the nodes are keyed by key | The list passes the selected key |
| Tree view: a key that is also the start of other keys (`home` next to `home.title`) was only a group, so its translation couldn't be opened in the tree | Its name opens the key and the group, its arrow only the group |
| The Errors list on Save went nowhere: its items had no action, and only fields with a plain input could be focused (from the preview too) | An item opens its locale, block and field; every kind of field can be focused; a removed block's errors leave the list |
| Schema editors: unsaved changes were wiped whenever anyone saved any other schema of the space (the live schema list reloaded the form) | The form reloads only without unsaved changes; Save shows the schema the server answered, and not over edits made since |
| Content editor: the chosen locale jumped back to the default whenever any space changed (the live space list) | The chosen locale is kept while the space has it |
| Edit Field: a Schema / Schemas field could allow no schema at all: the picker selected nothing (its value started as `undefined`) | The allowed schemas start as an empty list |
| Enum editor: an existing value name was not refused (the taken names were replaced, not emptied, on load), and deleting a value freed another value's name | Emptied in place; the deleted value's own name is freed |
| Schema labels had no rules at all: duplicates, spaces, 1 character stored; adding one didn't count as an unsaved change | The same per-label check as translation labels (shared `LabelValidator`), a new list each time, the form marked changed |
| Edit Field's Display Name and Description labels pointed at the Settings tab's inputs (duplicate ids); Option/Options labels in the content editor pointed at nothing (`for="kind"`) | Settings ids renamed; the content editor's labels point at their select |
| Visual Editor: clicking a field of the document itself (not inside a block) on the preview did nothing | The field is focused after the walk through the blocks, not only inside it |
| Number fields ignored a limit of 0 (`if (field.minValue)`): a "minimum 0" price took -5 | Limits checked with `!= null` |
| Blocks in the editor showed `#<schema UUID>` (and the add-block menu fell back to it) instead of the schema's ID | The schema's name |
| Publishing or unpublishing from the content list reported a failure as a success toast | An error toast |
| Document status was an icon with a tooltip only (no text for assistive technology) | The status as the icon's accessible name; also names for the field's translate button and the editor's root breadcrumb |
| Image preview: on a window under ~980 px high the caption and Close were below the screen (a fixed `min-h-[800px]` beat the maximum) | The minimum size is capped by the window |
| Admin → Users offered "Regenerate Metadata" as a permission: it is an admin-only task kind, and the server refused the whole invite or save with it ticked | Not offered; a unit test checks the dialog offers exactly the server's permissions |
| Google / Microsoft sign-in refused (no account, unverified email, disabled): the reason was never shown — the login page's session check (401) made the API interceptor navigate to `/auth/login`, dropping `?error=` | No redirect while on a sign-in page (social login removed in 5.0.0) |
| Accessibility scan: the sidebar's collapsible menu sat between `<ul>` and `<li>`; list items without a list (item groups, the translation list); unnamed page-size select, help link, progress bars and provider icons; a focusable button hidden from assistive technology; Settings tabs pointing at no panel | Fixed (item groups are lists, as in shadcn; labels; the routed page is the tab panel) |
| Google / Microsoft sign-in of a disabled account was refused, but the provider identity was linked to the account first | Disabled is checked before linking (social login removed in 5.0.0) |
| A user added with a password (required in Add User) who signed in with Google or Microsoft was held on "Choose a new password", which asks for the password the admin typed | The provider sign-in deletes a password still to be changed; the password in Add User is optional (social login removed in 5.0.0; the password stays optional, a reset link sets it) |
| The space switcher, the editor's locale menu and the Link field's type menu stayed open after a pick (Spartan's radio menu items keep the menu open by default) | `[keepOpen]="false"` on those items, from the app; the e2e helpers (`switchSpace`, `editorLocale`) and `contents/fields-relations` require the menu to close by itself |
| Image preview dialog had no accessible name (its `aria-labelledby` pointed at no element; the picture was "thumbnail") | A visually hidden title and the picture's alt are the file name (unit test; `assets/views` finds the dialog by name) |
| Asset card picture (grid layout) was hidden from assistive technology yet clickable, and opened on any key press | A button "Open <file>" that opens with Enter or Space only (unit test) |
| Every Link field's "Open in a new tab" switch had the id `target`: a second Link field's label pointed at the first one's switch | The id is per field (unit test) |
| Choice cards (token type, space template): axe found the radios unlabelled (the label wraps the radio with its title and description) | Each radio is named by its title (`aria-labelledby`) and described by its description (unit test on the real template) |
| The remove button of a chip (webhook events, allowed schemas) had no name | "Remove <value>" (`llChipRemoveLabel`, an app directive on `hlm-combobox-chip`) |
| The Visual Editor's resize handle (a focusable separator) had no value (`aria-valuenow`, required for a window splitter) | The size of the panel before it, in % (`llSplitterValue`, an app directive: `packages/ui` stays as Spartan ships it) |
| Asset / Assets file type was ignored by the picker when set in the schema editor (it saves `fileType`, the picker read only `fileTypes`), and editing a template's schema dropped its filter | `fileType` is the only file type of a field: `fileTypes` is gone from the model, the templates use `fileType`, and the Firebase import turns `fileTypes` into `fileType` (unit tests, `firebase-import`) |
| Schema editors: a live refetch that started before Save and answered after it put the old schema back into the (just saved, so pristine) form; a label removed then removed every label (found as a flake of `schemas/settings` under load) | An answer older than the version just saved, or than the form's, is ignored (unit tests, Root/Node and Enum editors) |
| A rate-limited sign-in (429) said "User or password is wrong", also to someone typing the right password | "Too many sign-in attempts. Try again in a minute." (unit test; `limits/limits`) |
| Icon-only buttons had no accessible name (screen readers, tests) | `aria-label` from the tooltip text; labels for the translation locale selects and the space name |
| Tasks page: the status column was an icon with a tooltip only (no name for assistive technology), the tooltip the raw value (`finished`) | The status in words as the icon's accessible name and tooltip (`statusLabel`); the page is gone since |
| Translations Export and Import dialogs: the Type and Locale labels pointed at the select's wrapper, not its button, so the selects had no name | The labels point at the trigger (`buttonId`), as in the other dialogs |
| After a failed request some buttons kept spinning (the loading flag was reset only on `complete`, which an error never reaches): the schema editors' Save, Translations' Publish and value save, the detail panel's Translate | Reset on error too, as the document editor already did; unit tests per button, and `translations/edit` makes a Publish fail once (answered with a 400) and publishes again |
| Translate Locale reported no step while it saved: "Translating 9,980 / 9,980" for the whole save (about 7 s for 10,000 values in e2e) | A `Writing` step around the save, as in the imports; since then Translate Locale saves with every step and is no task (`translations/translate`) |
| The Content Security Policy (report-only) allowed one script hash, but the build's inline critical-CSS loader (`data-beasties-media`) has another: enforced, the policy would have blocked it | The hashes of the built `index.html`'s inline scripts are read at startup and the policy is enforced (`apps/server/src/infra/static/static-site.ts`); the error guard fails a test on a violation |
| Enum values were sorted by name in the content editor, whatever their order in the enum (which the enum editor lets you change by drag), and the sort mutated the shared schema objects | The enum's own order, unchanged (`schemas/references`) |
| Reference / References: the field's Path ("Path to be filtered by") was stored but never used: the picker offered every document | The picker opens in the path's folder and offers only its documents ([reference-path-filter.md](../../docs/roadmap/reference-path-filter.md)); e2e still to write |
| An open row menu closed whenever anything in its list changed: a list read again drew every row anew | `ll-table` tracks rows by their id (`lists/row-menus`) |
| Text under WCAG AA's contrast (4.5:1) in the light theme: keyboard hints, the description on a selected choice card, destructive buttons, and the Danger Zone tab when not selected | A darker grey and red than Spartan's theme (`apps/web/src/styles.css`), the tab at 80 % instead of 60 % (`a11y/pages`) |
| Saving a schema turned off Translatable of its Date and Time fields, whichever field was edited: the form read a stored one as a new text field | One table of the settings of each kind (`field-settings.ts`) for both the form and its stored values (`schemas/fields`) |
| Schema editor: a field's kind chosen with the keyboard kept the settings of the old kind in the form: inputs of the new kind did not work, and what was typed in them was lost on Save | The form follows its Kind control, not the click on an option (`schemas/fields`) |
| Saving a schema wrote `fileType: any` on every Asset field without a file type, and emptied texts as `''`: `schema diff` showed changes nobody made | One definition of what is stored for the editor, the push, the export and the comparison (`storedSettings`; `schemas/round-trip`) |

The suite also caught bugs that were being fixed at the same time on `refactor/monorepo-structure`; their tests now
guard those fixes: new tokens locked to Public and "Add Webhook" titled "Edit Webhook" (`b7dfc4ec`), inviting a Custom
user failing on the Lock switch (`1258e5d3`), a generic "An error occurred." toast next to every handled API error,
including for a user without a role (`b2e0382d`), and "NaN characters left" in the schema editors (`3d3d2cef`).

### Open findings

| Finding | Where |
|---|---|
| Key uniqueness: the UI refuses a key in any letter case, the server only the exact key (via the API `Home.Title` and `home.title` can both exist) | Not asserted |
| Content rules (required, lengths, limits) are checked in the browser only: the API stores content that breaks them | `contents/validation` pins today's behaviour |
| Admin → Users: an admin's own row offers Delete but not Disable. The server deletes them while another active admin remains, and refuses the last one (409) | Product decision; `apps/server/test/users.test.ts` ("the last active admin") pins the refusal, `admin/users` asserts only that Disable is not offered |
| Deleting a locale keeps its stored values (translations, content): the CDN no longer serves them, but adding the locale again brings the old values back | Product decision; `space/locales` pins today's behaviour |
| Asset names may repeat in a folder (upload, Move, the dialogs) | Roadmap to-do [asset-names.md](../../docs/roadmap/asset-names.md), N2; a "roadmap check" test pins today's behaviour |
