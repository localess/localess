# Localess end-to-end tests

Playwright tests that drive the real application: the production Angular build served by the built NestJS server,
on a fresh embedded Postgres. They answer one question after a change: does the application still work for a user,
and do the APIs other systems depend on still keep their contract?

What is covered, what is planned and how each area is tested: [TEST-PLAN.md](TEST-PLAN.md).

## Commands

From the repo root:

```bash
pnpm e2e:install   # once: download Chromium (and, on Linux, its system libraries)
pnpm e2e           # build the SPA (build:prod) and the server, then run every test   (CI runs this)
pnpm e2e:run       # every test, against the existing builds (rebuild after changing app code!)
pnpm e2e:smoke     # the critical path only (tests tagged @smoke, ~30 s), against the existing builds
pnpm e2e:ui        # Playwright UI mode: pick tests, watch them, time-travel through each step
```

Inside `apps/e2e` (or `pnpm --filter @localess/e2e <script>`): `test`, `test:smoke`, `test:ui`, `report` (open the
last HTML report), `typecheck`, `lint` / `lint:fix` (ESLint, type-aware: a missing `await` is an error). Playwright options pass through, without a `--` (pnpm would hand it to Playwright, which then takes every option after it
for a test filter): `pnpm e2e:run tests/contents --headed`,
`--debug`, `--project=api`, `--repeat-each=3`, `--grep "Translations"`.

A failed test keeps a screenshot, a video and a trace in `test-results/`; `pnpm exec playwright show-trace <trace.zip>`
replays it step by step. In CI the HTML report (and the traces of failures) are uploaded as artifacts.

CI (`.github/workflows/build.yml`) builds the SPA and the server once (`e2e-build`) for every e2e job, runs the suite in
two shards (`e2e`, `--shard=1/2` and `2/2`, each writing a blob report with `E2E_BLOB=1`) and merges them into one HTML
report (`e2e-report`). A test that passes only on its retry fails the run (`failOnFlakyTests`).

Environment: `E2E_PORT` (3100), `E2E_MAIL_PORT` (3102, 3103 for its mailbox and 3104 for the fake Unsplash), `E2E_PG_PORT`
(5544), the limits server's `E2E_LIMITS_PORT` (3110), `E2E_LIMITS_MAIL_PORT` (3112–3114),
`E2E_LIMITS_PG_PORT` (5545), `E2E_WORKERS` (a number or a percentage; CI 2, locally half the cores).

Two other setups, both run in CI (`.github/workflows/build.yml`):

- **External Postgres** (`e2e-postgres`): `E2E_DATABASE_URL=postgres://…` makes the server use that database
  (`DATABASE_URL`) instead of the embedded one. The start script **empties it** (drops the `public` and `drizzle`
  schemas) before every run, so point it at a throwaway database only. Only `E2E_DATABASE_URL` is used: a
  `DATABASE_URL` in your shell is ignored (removed before the server starts), so a run never touches your own database.
- **A server already running** (`e2e-docker`, the Docker image): `E2E_BASE_URL=http://localhost:3100 pnpm e2e:smoke`
  starts no server and runs against that one. It must be set up for the tests it runs: the admin of
  `tests/support/env.ts`, `LOCALESS_LOGIN_RATE_LIMIT=10000` and `LOCALESS_WEBHOOK_ALLOW_INTERNAL=true` for the smoke
  suite, on the host network (the webhook receiver and the preview site listen on 127.0.0.1). The full suite also needs
  the mail catcher, the translation stub and the CLI next to the server, so it runs only
  with the server this suite starts.

## Upgrade test (`upgrade/`)

`pnpm e2e:upgrade` (needs Docker, with host networking; CI job `e2e-upgrade`) upgrades a real installation to the code you have:

1. It builds the image (`localess:upgrade`), and starts a published one: the last release (from the git tags), then 5.0.0, the oldest
   one can upgrade from in one step.
2. `fill.ts` fills it through the App API: the space templates with every field kind and with 10,000 translations, files in folders,
   published versions and drafts that differ, a user of every role, a token of every type, a signed webhook, and what that release still had
   (tasks).
3. `record.ts` reads everything a user, a website and the CLI get: lists, documents, the CDN in every locale (published and draft),
   files byte by byte, the Management API, who can sign in and what they may open, with their password and the session they had.
4. The container is replaced by the new image on the same data, and the same is read again.
5. **Any difference fails**, unless `changes.ts` has a reason for it. A changed field, a missing one, and in the public APIs
   an added one too. Then a document is published: the CDN delivers it, and the webhook is signed with the secret it had.
6. The smoke tests run on the upgraded installation.

**It fails on a change you made on purpose?** Add it to `EXPECTED` in `upgrade/changes.ts` with the release that brings it, and to the
[upgrade notes](../../docs/deployment/updates.md#upgrade-notes). **A new kind of data** (a table, a setting) belongs into `fill.ts`
(`isBefore(version, …)` for releases without it) and `record.ts`.

One release alone, on an image built before: `node apps/e2e/upgrade/run.ts --from 5.1.0 --image localess:upgrade --no-smoke` (10 seconds).
`E2E_UPGRADE_PORT` (3120) and `E2E_UPGRADE_PG_PORT` (5546) let two run at once, with `--no-smoke`. The container and its volume
(`localess-upgrade-<port>`) are removed at the end. The files run in Node itself, without a build: no parameter properties or
enums. `upgrade.test.ts` (`pnpm test:scripts`) tests the comparison.

## How a run works

1. `playwright.config.ts` starts `scripts/start-server.mjs` (Playwright `webServer`) and waits for `/api/health`.
2. The script deletes `apps/e2e/.data` and starts `apps/server/dist/main.js` on port 3100 with an embedded Postgres
   on port 5544, serving `apps/web/dist/browser`. It refuses to start if either build is missing. The ports differ
   from `pnpm dev` (3000 / 5433), so both can run at once. Next to it the script starts a mail catcher for "forgot password" emails (SMTP on 3102, the received mails as JSON on 3103,
   read by `tests/support/mail.ts`) and a fake Unsplash API for Admin → Settings → Integrations (3104).
3. The server seeds the first admin from `LOCALESS_ADMIN_EMAIL` / `LOCALESS_ADMIN_PASSWORD` (`ADMIN` in
   `tests/support/env.ts`: `initialPassword`) with the "Hello World" space, as on a new installation. That password
   must be changed at the first sign-in, so the setup project changes it to `ADMIN.password` (below). Machine translation uses the `stub` provider, and webhooks
   may call loopback addresses (for the local receiver).
4. The `setup` project (`tests/auth.setup.ts`) signs in through the login form, chooses `ADMIN.password` on the
   "Choose a new password" form, and saves the session to `.auth/admin.json`. Two projects depend on it:
   - `ui`: Chromium, every spec except `tests/api` and `tests/limits`.
   - `api`: no browser, `tests/api` (CDN API, Management API, platform rules).
5. Tests run in parallel against that one server. That works because every test owns its data (below).
6. A second server starts next to it with low limits, for `tests/limits` only (project `limits`): uploads up to 1 MB
   and 3 sign-in attempts a minute (`LIMITS` in `tests/support/env.ts`), on port 3110 with its own embedded Postgres
   (5545), data directory (`.data-limits`) and mail catcher (3112–3114). Not started with
   `E2E_BASE_URL`.

## Layout

```
playwright.config.ts        # server, ports, projects (setup → ui, api; limits), reporters, traces
playwright.demos.config.ts  # the product videos (demos/), on their own server
upgrade/                    # the upgrade test: an older release, filled, then the new image on its data
scripts/start-server.mjs    # wipes the data directory and starts the built server (mail catcher, fake Unsplash)
TEST-PLAN.md                # the catalogue: what can be tested, how, and what is automated
tests/
├── support/
│   ├── env.ts              # port, seeded admin credentials, session file
│   ├── fixtures.ts         # `test`: api, space, createUser, signInAs, newClient, cleanup, error guard, offline browser
│   ├── app-api.ts          # App API client for test data (spaces, translations, schemas, contents, assets, ...)
│   ├── files.ts            # a 1×1 PNG, a PDF and a text file for uploads
│   ├── assets.ts           # asset read-back from the App API and the CDN
│   ├── webhook-receiver.ts # local HTTP endpoint for webhook deliveries (its answer status can be set)
│   ├── translations.ts     # English / German / Romanian setup, API and CDN read-back, the translation stub
│   ├── schemas.ts          # schema read-back from the App API, `createEnum`
│   ├── sessions.ts         # `SessionProbe` (the `probe` fixture)
│   ├── text.ts             # `escapeRegExp` (names in a RegExp), `exactly` (a whole text, e.g. a count)
│   ├── contents.ts         # content read-back, a CDN client (public / preview), a Root schema helper
│   ├── preview-site.ts     # a local customer site for the Visual Editor (loads sync-v1.js)
│   ├── app-routes.ts       # the App API routes and their access, read from the server's controllers
│   ├── requests.ts         # `recordListReads`: the list reads (assets, contents) a page makes
│   ├── large-translations.ts, contents-fields.ts, assets-large.ts, contents-large.ts  # the test templates' rules, restated
│   └── mail.ts             # mails from the mail catcher ("forgot password")
├── pages/                  # page objects (one per page) and shared helpers (dialogs: `dialog`, `expectRefused`, `cancel`,
│                           # `answerConfirm`, row menus; toasts; drag and drop)
├── auth.setup.ts           # signs in once for the other specs
├── seed.spec.ts            # where the Playwright Test Agents start (a fresh space)
├── api/                    # platform, CDN API, Management API (translations, schemas, OpenAPI), role matrix, users for admins only, CLI, test templates
├── auth/                   # login, logout, deep links, password reset (link and email), restricted users, what a viewer reads, roles in single spaces
├── admin/                  # Admin → Users, Admin → Spaces (templates, paging), Admin → Settings → Integrations
├── me/                     # profile
├── space/                  # settings (general, locales, environments, tokens, webhooks and their deliveries, members, danger zone), dashboard, navigation
├── translations/           # add, edit, delete, labels, search and language, machine translation, import and export, list and tree views, a large space
├── assets/                 # upload, create folder, rename, move, delete (refused in use), replace, search, grid layout and preview, a narrow window, 1,000 files
├── schemas/                # create, fields (and the content editor), settings, references, enum values, edit ID and delete, what a save takes off the website, deprecated, code and editor in sync, list
├── contents/               # folders and documents, lifecycle, every field kind, blocks, validation, locales, delivery, Visual Editor, a narrow window, the prepared spaces
├── confirmations/          # Cancel changes nothing: destructive confirmations and form dialogs
├── limits/                 # on the second server (low limits): a too-large upload, the sign-in rate limit
└── a11y/                   # axe-core scan (WCAG 2 A / AA): pages, dialogs, the Visual Editor
```

## Agents and skills

- Project skills (`.claude/skills/`, sources in `.agents/skills/`): `writing-localess-e2e-tests` (how a test here is
  written and verified, and how a whole feature is covered: agreed scenarios, round by round), and the vendored generic
  `playwright-best-practices` (Currents.dev; see its `SOURCE.md`).
- Playwright Test Agents (`npx playwright init-agents --loop=claude`, Playwright 1.56+): `.claude/agents/` holds the
  planner, generator and healer, `.mcp.json` (repo root) their MCP server (started in this workspace, headless), `tests/seed.spec.ts`
  the environment they start from (the fixtures: own space, error guard), `specs/` their Markdown plans. Their output is
  a draft, rewritten to the skill; each definition ends with a Localess section (re-add it after regenerating them,
  e.g. after a Playwright upgrade). Restart Claude Code once so it loads `.mcp.json` and the agents.

## Product videos (`demos/`)

Scripted walkthroughs for the website, recorded by Playwright, not tests: `pnpm demos` from the root (or one:
`pnpm demos schemas`) records each `demos/*.demo.ts` into `demo-videos/<name>.webm` (1600×900, VP9; gitignored), and, with ffmpeg installed,
`<name>.mp4` (H.264) and `<name>-poster.jpg` (the title card) for the website's `<video poster>`. They run
on their own server (`playwright.demos.config.ts`: port 3300, `.data-demos`, admin "Alex Morgan"), so the e2e suite
can run at the same time; each demo creates an "Acme Website" space with English, German and French and deletes it after.

`demos/support/director.ts` makes them watchable: a title card, captions, a visible pointer with click ripples (kept in
front of dialogs and menus, which are in the browser's top layer), the pointer gliding to each control, typing at a
readable speed. `demos/support/images.ts` draws the sample pictures. A demo is a script: change the wording or the steps
there, then record again. Requires the builds (`pnpm build:prod`, `pnpm server:build`).
What is still to come (a scenario and video per feature, doc screenshots, one shared "Acme" space):
[docs/roadmap/documentation-media.md](../../docs/roadmap/documentation-media.md).

## Fixtures (`tests/support/fixtures.ts`)

Import `test` and `expect` from `./support/fixtures` (not `@playwright/test`):

| Fixture | What it gives |
|---|---|
| `space` | A new space (default locale English, no tokens), deleted after the test. With `test.use({ spaceTemplate: 'translations_large' })` it is made from that template in the same request (below) |
| `api` | `AppApi` as the admin, for test data: `createTranslation`, `createSchema` (with fields), `createDocument`, `saveDocumentData`, `publishContent`, `uploadAsset`, `createToken`, `createWebhook`, `createUser`, ... It has its own session, so it works in specs that start signed out |
| `createUser(options)` | A user with a unique email and known password (`role`, in every space: a viewer unless given, `null` for none; `spaceMembers`: a role in single spaces), deleted after the test. The password is the user's own unless `passwordChangeRequired: true` (then the first sign-in asks for a new one) |
| `signInAs(user)` | A page in its own browser context, signed in as that user (no localStorage: like a fresh browser) |
| `signedOutPage()` | A page in its own browser context, signed out (no session, no localStorage), with the error guard and offline routing |
| `page` | As usual, plus the **error guard** (below) |
| `newClient(headers?)` | An HTTP client without the admin session (for token-only and signed-out checks), disposed after the test; outside a fixture, `anonymousRequest(playwright, baseURL)` |
| `cleanup` | `cleanup.space(name)` / `cleanup.user(email)`: deletes, after the test, a space or user the test creates through the UI |
| `probe` | Signs in with an email and password in a client of its own: `canSignIn`, `accessOf` (role, which App API areas answer), then `probe.request` as that user |

**Prepared spaces.** Instead of building large test data call by call, a spec can start from a **test template**
(offered only with `LOCALESS_TEST_TEMPLATES=true`, which the e2e server and `pnpm dev` set; never in production):
`test.use({ spaceTemplate: 'translations_large' })` gives each test its own space with English, German and French and
10,000 generated translations, nothing published. The data follows a fixed rule; `support/large-translations.ts`
restates it for expectations (written separately from the server's generator, so a generator bug fails a test).
Example: `translations/large-space.spec.ts`. `contents_fields` gives every field kind in English, German and French
(translatable and not, five nested levels), three files in `Media` and reference targets, restated in
`support/contents-fields.ts`; example: `contents/template-fields.spec.ts`. Design: `docs/roadmap/space-templates.md`,
`docs/roadmap/contents-template.md`. `assets_large` gives 1,000 files in one folder (`support/assets-large.ts`;
example: `assets/template-large.spec.ts`; design `docs/roadmap/assets-template.md`). `contents_large` gives 2,000 documents in a deep tree
(`support/contents-large.ts`; example: `contents/template-large.spec.ts`; design `docs/roadmap/contents-large-template.md`).

**Error guard.** Every page (`page`, `signInAs` and `signedOutPage` pages, and popups they open) records uncaught
errors, everything reported to Angular's `ErrorHandler` (what users see as the "An error occurred." toast) and every
server error (5xx) of an `/api/` call, also one the app handles quietly, and every Content Security Policy violation; the test fails if there were any. Open browser
contexts through these fixtures, not `browser.newContext()`, or the page has no guard and reaches the internet. A test
that expects one (a known issue) declares it: `test.use({ allowedAppErrors: [/403 \S+\/api\/app\/spaces /] })`.
Errors after teardown has started deleting the test's data are ignored. Teardown fails when it can't delete what a
test created (a 404, already deleted by the test, is fine): leaked data would otherwise go unnoticed.

**Offline.** Every browser context aborts requests to anything but the server under test and `127.0.0.1` (sites a test serves itself, like the Visual Editor's preview site),
web fonts included: runs don't depend on the internet, and the app is checked as an install without internet access.

## Writing tests

- **One test per user-visible flow**, named for the behaviour (`'regenerating a token cuts off the old value'`).
  Tag the critical path with `@smoke` in the title; keep that set small and fast.
- **Set up through the API, act through the UI, check both.** Only the flow under test goes through the browser.
  After the toast, check that the change was really saved: reload, or read it back through the API or the CDN.
- **`expectToast` waits for a new toast**: one an earlier call matched does not count again, so after two saves in a
  row the second waits for its own toast. A toast found another way (a raw `[data-sonner-toast]`
  locator) has no such guard and can match the previous one with the same message: confirm the result instead (the
  new row, `expect.poll` on the API, or the server's answer, `page.waitForResponse`, as `WebhooksPage.save` does).
- **Own your data.** Use `space` / `createUser`; give anything else unique names (`uniqueName`, `uniqueId`). Never
  change the seeded admin or the "Hello World" space: tests run in parallel.
- **Locate by role, label and text**, the way a user finds things. An icon-only button needs an `aria-label` (it
  also makes it usable with a screen reader): add one to the template rather than reaching for CSS selectors.
  Spartan selects and comboboxes need a `<label for>` pointing at their trigger (`buttonId`).
- **Keep selectors in page objects** (`tests/pages`), so a template change is fixed in one place.
- **Lists update live** (server-sent events). An open row menu stays open meanwhile (`lists/row-menus`), but a list
  still loading or changing its page replaces its rows: use `rowMenu` / `expectRowMenu` from `pages/dialogs.ts`, which
  retry. Wait for a form to show its loaded value before typing into it.
- **Native dialogs** (`window.confirm` of the unsaved-changes guard) are answered in a `page.once('dialog')`
  listener registered before the click.
- Never use fixed waits (`waitForTimeout`); `expect` retries until its timeout, `expect.poll` for non-UI values.
- When a test finds a bug, fix it with a unit test next to the code, keep the e2e test, and add it to the findings in
  [TEST-PLAN.md](TEST-PLAN.md). If it can't be fixed now, allow the error in that test and list it as an open finding.
