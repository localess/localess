# Updates, Backups and Rollback

> Related: [Deployment Overview](overview.md) · [Docker](docker.md) · [Production](production.md) · [Health Check](check.md)

## Upgrading

An upgrade is: new image, restart. Pending database migrations apply automatically on boot. The release notes
on GitHub list the versions; the image tags are described in [Docker](docker.md#the-image).

**Docker Compose** — change the version in `docker-compose.yml` (`image: ghcr.io/localess/localess:<new version>`),
then:

```bash
docker compose pull
docker compose up -d
docker compose logs -f localess
docker compose exec localess node server/dist/cli.js check
```

For new settings, compare your `docker-compose.yml` with the new release's
(`https://raw.githubusercontent.com/localess/localess/v<new version>/docker-compose.yml`); the upgrade notes below
list the ones that matter.

**Single container** — pull the new tag ([the tags](docker.md#the-image)), then replace the container on the same volume:

```bash
docker pull ghcr.io/localess/localess:<new version>
docker stop localess && docker rm localess
docker run -d --name localess -p 3000:3000 -v localess-data:/data … ghcr.io/localess/localess:<new version>
```

**Built from source** (see [Building from source](docker.md#building-from-source)) — `git pull`, then
`docker compose up -d --build`, or `docker build -t localess .` and replace the container as above.

**Bare Node**

```bash
git pull
pnpm install --frozen-lockfile
pnpm version:generate && pnpm build:prod && pnpm server:build
# restart the process (systemctl restart localess, …)
```

Users stay signed in through the restart: sessions live in the database. A tab opened or reloaded while the server is
down shows "The server is unavailable. Retrying…" on its loading screen and opens the page asked for once the server
answers; tabs already open reconnect on their own and ask the user to reload the page. Two cases don't ask: a tab
still running 5.0.0, and going back to an older version. Tell your users to reload then.

**Take a backup before every upgrade** (below). Migrations are forward-only: there is no
"migrate down", so the backup is your way back.

### Upgrade notes

**5.4.0** says what a schema change takes off the website before it is saved, and lets a schema, a field, an enum or one of its
values be marked **Deprecated** while content is moved. A file that documents use can no longer be deleted, and **Replace…** puts
another one in its place everywhere. Migration `0004` applies on boot; it adds two empty columns, rewrites the
placeholders of the Visual Editor's environment URLs and removes spaces around display names of schemas and fields.

- **Breaking: update `@localess/cli` to 5.4.0 together with Localess**, in every project and pipeline that runs `schema pull`, `schema diff`,
  `schema push` or `type generate`. An older CLI is refused there with the command to update it, since its push would take the new
  **Deprecated** marks off without a word. CLI 5.4.0 in turn needs Localess 5.4.0 for these commands. `login` and the `translation`
  commands work with any 5.x on either side, and so do the SDKs on websites.
- **Breaking: a push that takes content off the website stops in a pipeline.** In a terminal it asks. `schema push --accept-data-loss`
  accepts such a change.
- **Spaces around a schema's or field's display name** are refused in a push too, as the editor always did. The upgrade removes the stored
  ones; remove them from your code as well.
- **A deprecated field can't be required:** marking it turns Required off, and a push with both is refused.
- **Check first, before anyone edits documents: is Translatable still on for your fields of the kind Date and Time?** Before 5.4.0 any save of a
  schema in the editor turned it off for them, whichever field was edited (not for the kind Date). Turn it on again where it is missing: the
  next save of a document deletes the translations of a field that is not Translatable (next point).
- **The translations of a field that is no longer Translatable are deleted** by the next save of each document. They used to stay in the
  document, unseen. For documents not saved since, turning Translatable on again asks first when old translations would come back.
- **A Visual Editor environment URL has two placeholders:** `{locale}` and `{slug}`, which is now the full slug (`blog/hello`) and was its last
  part (`hello`). The upgrade rewrites the URLs that open the same page: `{fullSlug}` and `{parentSlug}/{slug}` become `{slug}`, and
  `https://site.com/{locale/}{fullSlug}` becomes `https://site.com/`. Check the others in Space Settings → Visual Editor: one with `{slug}`
  alone, such as `https://site.com/blog/{slug}`, now opens `/blog/blog/hello` (take `blog/` out), and one with another placeholder opens nothing until
  it is edited; the list says so. Without `{locale/}`, `https://site.com/{slug}?token=…` opens the site's default locale for every locale, and a
  connected page shows the text of the locale being edited.
- **A schema whose blocks are in documents** can no longer be renamed or deleted; the dialog lists the documents, and offers to mark it as
  deprecated instead.
- **A file that a document uses, or a folder holding one, can no longer be deleted**, by anyone; before, a warning could be ignored. Drafts
  and published versions both count, and so does the file's address in a text. Take the file out of its documents, or use **Replace…** in
  its menu: it puts another file of the same kind in all of them, and what is published changes at once, without a publish. Addresses written
  in a website's own code are not seen. A list that holds both files keeps the new one once, and can then hold fewer files than its
  Min Values: the editor asks for another one at the next save.
- **A save that brings in a file that was deleted meanwhile is refused**, naming the field. A document that already misses a file can still
  be saved.
- **A field that is deleted and added again** under the same name shows its old values and translations again, without a question. A file that only
  such a field names doesn't count as used once its documents are published again: if it was deleted meanwhile, the field shows it as
  missing, and a publish puts its address on the website.
- **Names have one length everywhere**, in the forms and on the server: spaces, environments, access tokens and webhooks 2 to 50 characters
  (30 before, 50 for webhooks; two-letter names such as `QA` are new), a user's display name up to 100, documents, assets and their folders 1 to 250 (the API took 500), a content slug 1 to 200,
  with a letter or digit at its end (the server took `my-post-`, and 1 to 200 characters for the first four names). A stored one that
  breaks a rule keeps working, and has to be changed when it is next edited. A slug can start with a digit or a capital in the
  dialogs too: `2024`. An uploaded file with a longer name is not refused: the asset's name is cut.
- **Labels, descriptions and alt texts** have the limits of the forms on the server too: a translation's label 2 to 50 characters
  without spaces (200 before), its description 250 (2,000 before), an image's alt text 500 (2,000 before). Stored ones keep working;
  the dialog says what to change when it is next edited. An environment's URL can now have 2,048 characters in the form (250 before).
- **`schema push --delete-schemas-not-in-code`** of the new CLI deletes schemas that the code no longer has and nothing uses: a deprecated one
  without a question, any other after a yes in a terminal. In a pipeline the others are kept, and the push still succeeds. Without the
  option a push deletes none, as before.
- **Limits for lists and dates:** References, Assets and Schemas fields take Min and Max Values, as Options did, and Date and Date and Time
  fields an Earliest and a Latest date. They are checked when a document is saved; nothing stored changes, and published pages stay as
  they are. A document that breaks a new limit says so when it is next edited.
- **A field's name and display name** can have 50 characters now, 30 before.
- **`schema diff` no longer shows changes nobody made:** the schema editor wrote `fileType: any` on every Asset field it saved, and empty
  texts. They count as none now, in the editor, the push, the pull and the diff.
- **Security:** a very long field name in a schema request of a Developer or a management token could keep the server busy for
  minutes, for every space. Such a name is refused at once now.
- **Going back to 5.3.0** is possible without restoring the backup: it starts on the upgraded database, and nothing is dropped. But an environment URL with `{slug}` opens the last part of the full slug again, and the older editor saves schemas, fields and values without their
  `deprecated` and their new limits, and can't save a schema that has a field with a longer name or display name than 30 characters.

**5.3.0** imports and exports translations in the dialog itself, removes the zip exports and imports and the Regenerate
Metadata button, and runs Translate Locale from the browser. With nothing left to run as a task, the **Tasks page is
gone**. Published pages now show changes to the pages, links and images they use at once. Migration `0003`
applies on boot.

- **Before the upgrade, download the exports you still need:** the migration deletes the whole history of tasks, every
  past export and import with its log and its stored file. What was imported or translated stays, of course. A task still waiting or
  running at the upgrade has to be started again.
- **Translations → Export and Import** now work on one locale at a time, as flat (`"nav.home": "Home"`) or nested JSON. Export can
  include the keys without a text, for a translator to fill in. Import shows what would change before it saves, and takes files of up to 5 MB: larger ones go through the CLI (`npx @localess/cli translation push`) or in
  several files. Descriptions and labels are not in that file.
- **Schemas → Export and Import** are gone. Copy schemas to another space with the CLI: `npx @localess/cli schema pull`,
  then `npx @localess/cli schema push`.
- **`.localess.zip`, `.llt.zip` and `.lls.zip` files can no longer be imported.** Import the ones you still need before the
  upgrade.
- **Assets → Regenerate Metadata** is gone: the server reads images and videos again by itself when an upgrade reads more
  from them. This upgrade does it once for assets imported from Firebase and for images and videos without metadata, in the background; with a
  bucket, each of those files is downloaded once.
- **Translate Locale** saves its translations step by step while the tab stays open, and can be cancelled.
- **Pages show what they use as it is now.** A page read with `resolveReference`, `resolveLink` or `resolveAsset` stayed in
  caches for up to a week with the old version of a referenced page, a link's old address or an image's old alt text. Now
  all documents of a space share one cache version: a publish, a moved page or a changed image reaches every page once the
  redirect expires (the token's Cache TTL, a minute by default). Caches ask for each page once more after the upgrade and
  after each publish. Sites need no change.
- **Several instances:** stop those on 5.2.0 before the first one on 5.3.0 starts. A page published through an old one while a new one
  already answers can stay in caches with its old version for up to a week. If you could not stop them, publish
  something in each space once only 5.3.0 is running.
- **Webhooks → Send Again:** a webhook's log has a button that sends its event again, to check a receiver that was fixed.
- **`LOCALESS_TASK_WORKER` and `LOCALESS_TASK_CONCURRENCY`** do nothing any more: remove them. The little background work that
  is left needs no setting: each job runs on one instance at a time.
- **One API request may hold 100,000 values** (every text, number, list and object in its JSON; 5 MB as before); more is refused with 413.
  Only a very large document, translation import or push reaches it: import or push in several parts.
- **Going back** to 5.2.0: restore the backup you took before the upgrade. Without it, 5.2.0 does not start on the upgraded database, unless
  `LOCALESS_TASK_WORKER=false` is set; it then runs without its imports, exports, Tasks page, Regenerate Metadata and
  Translate Locale.

**5.2.0** changes what each role may do, and adds roles per space. Migration `0002`
applies on boot. Nobody gets access to a space they could not open before; some people can do **less** until you change their role, so
go through Admin → Users before or right after the upgrade:

- **Translators become viewers.** The role Translator is gone: until you give them another role, they read and change
  nothing. Make those who go on translating an Editor, who may also write contents and assets, publish and delete. To list
  them before the upgrade: `SELECT email FROM users WHERE role = 'translator';`
- **Editors no longer import or export translations.** Make those who do a Developer.
- **Developers no longer manage a space:** its settings, locales, Visual Editor environments, API tokens and webhooks, and
  deleting all translations, are for the new role **Space Admin**. The CLI and your sites go on working: their tokens don't
  change.
- **Roles per space.** The role a user has today is their **global role** and applies in every space, as before. Admin →
  Users and Space Settings → Members now also give a role in a single space; the higher of the two applies. To keep someone
  to one space, set their global role to None and give them a role there ([User Roles](../frontend-permissions.md)).
- **Schemas is for developers.** Editors and viewers no longer see the section; content forms work as before.
- **Editors get the preview links:** Links, Draft JSON and Published JSON. Each opens with a
  token of the user that ends within the hour (after 15 minutes at the earliest), or once the person who opened it no longer has that access, so a link saved or
  sent to someone stops working; open it again from the app. To read drafts from a script or a site, use a Preview token. Your existing tokens don't change.
- **A new space has no tokens.** Create a Public or Preview token for your website in Space Settings → Access Tokens. A script that looked for the *Auto Generated Preview Token* of a new space finds none.
- **Access Tokens shows who created a token**, from the upgrade on: tokens you already have show `—` until they are
  regenerated. Taking the Space Admin role from someone now reminds you of the tokens they may still have; no token
  stops working by itself.
- **Webhooks moved** to Space Settings → Webhooks; old links redirect. The **Open API** page is gone: the CLI and
  `GET /api/management/v1/spaces/:spaceId/open-api` still give the document. **Tasks** has no menu item: open a task from
  its progress bar or its message.
- **Viewers get read-only screens** for documents, translations and assets, where the server refused their changes before.
- **Going back** to 5.1.0 takes access away, never gives more: it ignores the roles per space, and Space Admins have no
  access in it. Former translators stay viewers. Restore the backup to get the old roles back.

**5.1.0** has no migrations and no new required settings. What to know:

- **Reload open tabs once.** A tab still running 5.0.0 doesn't notice the upgrade: tell your users to reload the page.
  From 5.1.0 on, open tabs ask by themselves, and never reload on their own.
- **No notice of new releases in the app.** The sidebar no longer asks GitHub for the latest release. To hear of one,
  watch the releases of the repository on GitHub (Watch → Custom → Releases).
- **`/assets/version.json` is gone.** A script that read it finds the version in the `X-Localess-Version` header of every
  answer ([V1 API](../v1-api.md#versions-x-localess-version-and-426)).
- **Files over 32 MiB on Cloud Run** need `LOCALESS_HTTP2=true` and `--use-http2` together
  ([Google Cloud](google-cloud.md)). Leave it off everywhere else.

**5.0.0** is the first self-hosted release. Coming from a Firebase install (4.x), there is nothing to upgrade in place:
install 5.0.0, then bring the spaces over as [Migrating from Firebase](migrate-from-firebase.md) describes. What changes
for the people and sites that use it:

- **Postgres 18 or later, database in UTF8.** The server refuses anything else at boot, before any migration. The
  embedded Postgres and the Compose file are 18 and UTF8. A database in another encoding (`SHOW server_encoding`) can't
  hold text in every script; create it again with `ENCODING 'UTF8'` and import a dump.
- **API tokens are not carried over.** Create new ones in Space Settings → Tokens (Public for sites, Preview for drafts
  and the Visual Editor, Management for the CLI and CI), then update the sites (`?token=`) and CI.
- **The CLI is `@localess/cli` 5.** Version 4 does not work with this server. Run it as `npx @localess/cli …` (the
  `localess` package on npm is not Localess's) and log in with a Management token.
- **Management API.** Writes moved to `/api/management/v1` (`Authorization: Bearer` with a Management token). The old
  dev-tools and manage routes under `/api/v1` answer `404`. The CDN API answers on `/api/cdn/v1` and still on `/api/v1`.
  See [V1 API](../v1-api.md).
- **Kinds and types are lower case** in API data (`DOCUMENT` → `document`, `LINK` → `link`, `RICH_TEXT` → `richtext`):
  a site comparing `kind === 'LINK'` must compare the new value. Upper-case values stored or sent by older clients are
  still read, and `/links?kind=DOCUMENT` still filters.
- **Stricter CDN parameters.** An on/off flag (`resolveReference`, `resolveLink`, `resolveAsset`, `excludeChildren`,
  `thumbnail`) takes `true`, `false` or no value; `version` takes `published` or `draft`. Anything else (`1`, `TRUE`,
  `Draft`) answers a `400` cached for an hour, where 4.x ignored it.
- **Email and password only.** Google and Microsoft sign-in were removed: [Social login](../roadmap/social-login.md) says
  how users who had no password get one.

Also in 5.0.0:

- **Files in a bucket.** Files can now be stored on AWS S3, Google Cloud Storage or Cloudflare R2. Nothing changes for an
  install that doesn't set `LOCALESS_STORAGE_URL`. Not yet tested on the real services: try yours with a test
  installation first. See [Configuration](configuration.md#storage), also for moving the files.
- **Integrations in Admin → Settings.** DeepL, Google Cloud Translation and Unsplash can now be connected in the app;
  installs that set them in the environment keep working unchanged, and their cards are read-only. An install with
  **both** `DEEPL_API_KEY` and `GOOGLE_CLOUD_PROJECT` set used to send everything to DeepL; it now sends Google the
  language pairs DeepL doesn't support, and retries on Google when DeepL fails (key, quota, network). Set
  `LOCALESS_TRANSLATE_PRIMARY` to pick the provider tried first. See
  [Configuration](configuration.md#integrations-environment-or-admin--settings).
- **More languages, and machine translation for regional locales.** A space can add 88 more languages (every one Google
  Cloud Translation offers; 588 in all). A regional locale is now translated through its language (`de-AT` as `de`,
  `zh-Hant-TW` as Traditional Chinese) where 4.x offered no Translate button. Translating into English or Portuguese with
  DeepL no longer fails: it is sent `en-US` / `en-GB` and `pt-BR` / `pt-PT`.

### How migrations behave

- They run before the server starts listening, inside a Postgres advisory lock. With several
  instances, the first one migrates and the rest wait, then find nothing to do.
- If a migration fails, the server exits and does not serve requests. Fix the cause (see the log),
  or roll back.
- `db:migrate` runs them on demand without starting the server — useful as a separate deploy step.

---

## Backups

All state lives in two places. Back up both, at the same time, so the files match the rows that
reference them.

| What | Where | How |
|------|-------|-----|
| Database | External Postgres, or the embedded cluster in `$LOCALESS_DATA_DIR/pgdata` | `pg_dump` (or your provider's snapshots / point-in-time recovery) |
| Files | `$LOCALESS_DATA_DIR/storage` (`/data/storage` in Docker), or the [bucket](configuration.md#storage) | Any file-level copy: `rsync`, `tar`, volume snapshots. A bucket: `aws s3 sync` or `gcloud storage rsync` to another one, or the bucket's own versioning |
| Secret key | `$LOCALESS_DATA_DIR/secret.key` (`/data/secret.key` in Docker), unless `LOCALESS_SECRET_KEY` is set | Copy it once, **apart from the database backups** (a password manager), and again after each [rotation](#rotating-the-secret-key): a backup needs the key that was current when it was taken. Without it, keys saved in Admin → Settings → Integrations, and webhook secrets and header values, can't be read and must be entered again |

**Docker Compose:**

```bash
docker compose exec -T postgres pg_dump -U localess -Fc localess > localess-$(date +%F).dump
docker compose exec -T localess tar czf - -C /data storage > storage-$(date +%F).tgz
```

**Single container with the embedded database:** the image has no `pg_dump`, and the embedded
cluster only listens on `127.0.0.1` inside the container. Either borrow `pg_dump` from a Postgres
image that joins the container's network namespace while it runs:

```bash
docker run --rm --network container:localess postgres:18 \
  pg_dump -Fc postgres://localess:localess@127.0.0.1:5433/localess > localess-$(date +%F).dump
```

…and copy the files with `docker exec localess tar czf - -C /data storage > storage-$(date +%F).tgz`. Or stop the container and copy the whole `/data`
volume, which then contains both the database and the files:

```bash
docker stop localess
docker run --rm -v localess-data:/data -v "$PWD":/backup busybox \
  tar czf /backup/localess-data-$(date +%F).tgz -C /data .
docker start localess
```

Never copy `pgdata` while the server is running — a file copy of a live Postgres cluster is not a
consistent backup.

The platform thumbnails and previews (`spaces/*/assets/*/renditions/`) are rebuilt on demand; excluding them makes
backups smaller.

### Restoring

1. Stop Localess.
2. Restore the database (`pg_restore --clean --if-exists -d <db> localess.dump`, or put the
   `pgdata` copy back) and the files (the storage directory, or the bucket) from the **same** backup.
3. Start the image version that the backup was taken with, or a newer one (a newer one migrates
   forward on boot).
4. Publish (or edit) once in each space you care about. Until then the public API serves the restored data under
   the backup's `cv` values, which caches may hold from before; the next change moves the space to a `cv` that was
   never used before (versions are time-based, see [CDN caching](../cdn-caching.md#the-cv-cache-version-pattern)).

### Rotating the secret key

The secret key encrypts the keys saved in the app (integration keys, webhook secrets and header values). Rotate it when it may have leaked, or as routine. Each encrypted
value names the key that encrypted it (a fingerprint, never the key), so the new key takes over while the old one still
decrypts what it encrypted. At boot, a server that has previous keys moves every value to the current key, in the
background and in one transaction (a boot without previous keys runs no query for it); `check` says when the old key
encrypts nothing any more. Nothing has to be entered again. `secret:reseal` does the same move by hand.

**With the generated `secret.key`** (one instance, the default):

```bash
docker compose exec localess node server/dist/cli.js secret:rotate   # a new key on the file's first line, the old one kept below
docker compose restart localess                                      # encrypts with the new key, moves every value to it
docker compose exec localess node server/dist/cli.js check           # ✓ secret key rotation: … previous keys … seal nothing now
```

Then copy the new key apart from the database backups, and delete the old key's line from `secret.key` (keep a copy of
it as well: backups taken before the rotation need it). Blank lines and lines starting with `#` are ignored.

**With `LOCALESS_SECRET_KEY`** (several instances, or a key from a secret manager), in phases, so that during a rolling
restart no instance meets a value encrypted with a key it doesn't have:

1. Add the new key to `LOCALESS_SECRET_KEY_PREVIOUS` (comma-separated) on every instance and restart them: all of
   them can now decrypt with it.
2. Make the new key `LOCALESS_SECRET_KEY`, put the old one in `LOCALESS_SECRET_KEY_PREVIOUS`, and restart. The first
   instance up moves every value to the new key; the others, still on step 1's settings, can decrypt it.
3. Run `check`: nothing is left on the old key.
4. Remove the old key from `LOCALESS_SECRET_KEY_PREVIOUS` and restart. Keep a copy for the backups taken before.

With one instance, steps 1 and 2 can be one restart. `secret:rotate` with `LOCALESS_SECRET_KEY` set prints these
steps. A value encrypted with a key the server doesn't have is left as it is, with a warning in the log (the server
still starts) and in `check`: add that key to `LOCALESS_SECRET_KEY_PREVIOUS` and restart, or enter the value again.
`secret:reseal` moves the values by hand (it exits 1 when one can't be decrypted); it can be run at any time.

**Restoring an older backup** after a rotation: the backup's values name the key of their time. Give it back in
`LOCALESS_SECRET_KEY_PREVIOUS` (or as a line of `secret.key`) and restart.

---

## Rollback

Because migrations only go forward, a newer schema may not work with older code. To roll back an
upgrade:

1. Stop Localess (`docker compose down`, or `docker stop localess`).
2. Restore the database backup taken before the upgrade (files too, if anything was uploaded since).
3. Start the previous version: put its tag back in `docker-compose.yml` and `docker compose up -d` (or `docker run …`
   with the previous tag); built from source or bare Node, check out the previous release tag and build it.

If the upgrade contained no migrations (nothing new in `apps/server/drizzle/`), starting the previous
version is enough.

Changes made between the upgrade and the rollback are lost with the restore — keep the window short,
or save the affected translations (Translations → Export, one locale at a time) and schemas (`npx @localess/cli schema pull`)
first and bring them back after.
