# Spaces — Tasks Module

> Parent: [Spaces Overview](overview.md) · Related: [Translations](translations.md) · [Assets](assets.md) · [Import / Export](../../roadmap/import-export.md)

## Purpose

The long jobs of a space, run in the background by the server's task worker, and their history: Translation Import (one locale from a key-value JSON), Translate Locale (machine translation of a whole locale), and Regenerate Asset Metadata. The rule for what is a task: **it writes many rows and takes a while.** Reading is not one: exporting a locale as key-value JSON downloads at once.

There is no zip export or import of translations, schemas or contents any more, so no task makes a file ([Import / Export](../../roadmap/import-export.md)).

Whoever starts a task never has to visit this page. Starting it says "<kind> started" (`TaskNotifierService.watch`); the screen's action bar shows it queued, then running with its step and a bar (`ll-active-tasks`, below); when it ends, a toast tells the user who started it, wherever they are in the app: "<kind> finished" or "<kind> failed", each with **View** (the task page has the counts, or the reason and the problems, from its logs). This page is the history of the imports.

Everyone else on a screen whose data a task changes sees it in the **action bar** while it is queued or running: `ll-active-tasks` (`shared/components/active-tasks`), see [Active tasks on a screen](#active-tasks-on-a-screen).

## Route

```
/features/spaces/:spaceId/tasks             [CONTENT_WRITERS] → TasksComponent
/features/spaces/:spaceId/tasks/:taskId                    → TaskDetailComponent
```

The page has no sidebar item for now, for any role: a task is opened from **View task** in the action bar and from the toast at
its end.

## Key Files

```
apps/web/src/app/features/spaces/tasks/
  tasks.component.ts/html/scss
  task-detail/                       ← per-task detail: status, who started it, input, file, waited / ran, logs
apps/web/src/app/shared/components/active-tasks/           ← ll-active-tasks: the queued and running tasks in a screen's action bar
apps/web/src/app/core/services/task-notifier.service.ts    ← "<kind> finished / failed" for the user who started it
apps/web/src/app/shared/models/task.model.ts                ← kind labels, TASKS_PAGE_KINDS, formatTaskParams, formatTaskProgress
packages/shared/src/models/task.model.ts                    ← TASK_KIND_ROLES (the kinds each role may start), taskKindsFor()
```

## TasksComponent

A paginated `ll-table` (see the [Table](../../components/table.md)) of the space's **imports** (see Roles). Each row shows the kind, the status (with the step and count while running, from the progress events), the file, a description (its input: "Locale de (key-value JSON)", "en → de"; "Waited 40 s · ran 2 min 10 s"), who started it and when; the `id` and **Started by** columns hide below the `@5xl` container-query breakpoint. Rows navigate to `TaskDetailComponent`.

- `page` (`pagedResource`) — one page at a time (`TaskService.findAll()`, a live query on `GET …/tasks`, `Page<Task>`); `list` (`PagedList`, 20 per page) holds the query
- Sorting: only **Created At**, newest first by default
- `<ll-filter-toolbar>`: search (id or file name) and **Status**, on the server
- `canDownload(task)` / `onDownload(task)` — **Download uploaded file** (whatever the task's status), from `GET …/tasks/:id/download`
- `openDeleteDialog(task)` — confirms then deletes the task; a queued or running task can't be deleted (the server answers 409), so its space never runs two

## TaskDetailComponent (routed)

The task's status, who started it, its input, its file, how long it waited and ran, and its logs (filterable by level): what it did ("12 created · 40 updated · 1,200 unchanged · 3 skipped"), why it failed (an `error` line) and each problem (`warn` lines, `translations[42].key: invalid key`, at most 100).

## Task Kinds

| Started from | Kind | Runs | Roles |
|---|---|---|---|
| Translations → Import (a key-value `.json` with its locale) | `translation_import` (`params`: `{ type: 'translation-json-flat', locale }`) | sets that locale's values: adds missing keys, updates existing ones | `DEVELOPERS` |
| Translations → Translate Locale | `translation_translate` | machine-translates a locale (`params`: `{ type: 'translation-translate', sourceLocale, targetLocale, overwrite }`) | `CONTENT_WRITERS` |
| Assets → Regenerate Metadata | `asset_regen_metadata` | reads the metadata of every image and video again; one whose file is missing or can't be read keeps what it has and is named in the logs, and the task still finishes | `SPACE_ADMINS` |

A task's `params` is discriminated by its `type` (`translation-json-flat`, `translation-translate`), so the app switches on it alone (`formatTaskParams`). A task without a file is created with `POST /api/app/spaces/:s/tasks` (`{ kind: 'asset_regen_metadata' }`, or `{ kind: 'translation_translate', params: { type: 'translation-translate', … } }`); an import uploads the file in the same request as `multipart/form-data` to `POST …/tasks/import` (the `kind`, `type` and `locale` fields must precede the file; a `.json` of at most 50 MB). A task's file keeps its real name, sanitised (`sanitizeFileName`: the extension kept whole; in the base, letters, digits, `.`, `_`, `-`, the rest one `-`, empty → `file` (`переводы.json` → `file.json`); at most 150 characters): `spaces/{spaceId}/tasks/{taskId}/{name}`, the same name in `file.name` and the download.

## How a task runs

- **The queue** is the `tasks` table: the worker claims the oldest `queued` task of a space with **no task in progress** (`FOR UPDATE SKIP LOCKED`; a partial unique index on `tasks (space_id) WHERE status = 'in_progress'` stops two instances racing). So a space never runs two tasks at once; other spaces go ahead. An instance runs `LOCALESS_TASK_CONCURRENCY` tasks at once (default 1: an import holds its file in memory).
- **Progress** (`{ step, done, total? }`) is **published, not stored**: a `tasks` change event with `op: 'progress'`, at most once a second (the import `Reading file` → `Checking` → `Writing`, Regenerate Metadata `Regenerating`, Translate Locale `Translating` → `Writing`). Live queries do not read again on it; the list and `ll-active-tasks` show it. Every server instance keeps each running task's **latest progress in memory** (`TaskProgressService`, fed by the events it hears through `LISTEN`; dropped on the task's next `updated` or `deleted` event), so `GET …/tasks/active` answers it to a screen opened mid-task. An instance that just started knows a task's progress from its next event on.
- **Everything else a task has to say is in its logs:** its counts (`info`), why it failed (`error`), its problems (`warn`, at most 100, the summary giving the total). The task itself only says `finished` or `error`.
- **All or nothing:** an import checks every key first; any problem (a value that is not text or is too long, a new key outside the key rule) fails it, writing nothing. It then writes in one transaction. Translate Locale writes its values in one transaction at the end. Nothing is ever deleted.
- **Who started it** (`createdBy`), kept as long as that user exists.
- **Timing:** `started_at` (claimed), `finished_at` (ended); a running instance refreshes `heartbeat_at` every minute. A task `in_progress` with no heartbeat for 5 minutes was interrupted (its instance stopped): `error`, an `error` log line "Interrupted: the server running it stopped", not re-run, which frees its space.

## Roles

Each role sees **the kinds it can start** (`TASK_KIND_ROLES` in `packages/shared/src/models/task.model.ts`, the table above; the server checks it in `apps/server/src/modules/tasks/utils/task-roles.ts`): the list answers only those kinds (a filter on another kind gives an empty page), and another kind's task, logs or file answer 404. The role is the one in the task's space. An editor sees only Translate Locale tasks; a developer also the translation imports; a space admin every kind. The Tasks page lists **only imports** (`TASKS_PAGE_KINDS` in `shared/models/task.model.ts`; with one kind left it has no Kind filter): Translate Locale and Regenerate Asset Metadata are told while they run, in the `ll-active-tasks` of the screen whose data they change (Translations, Assets), and their task page stays open through its **View task** link. The page has no sidebar entry; its route is open to `CONTENT_WRITERS` for that link. The API lists every kind the role may start (`?kind=` narrows it). Every `tasks` and `task_logs` change event carries the task's `kind`; a `task_logs` event reaches only the roles that may start that kind (`modules/events/utils/event-access.ts`).

**The exception: what is active.** `GET …/tasks/active` and the `tasks` change events (its row, its progress) reach **every role**, whatever kinds it may start: an editor must see that a developer's import is about to overwrite the values in front of them. They carry no file (the active list leaves it out; the events never had one), so the task itself, its logs and its file stay with the roles of its kind; `ll-active-tasks` links to the task only for those.

## Active tasks on a screen

`ll-active-tasks` (`apps/web/src/app/shared/components/active-tasks/`) tells everyone on a screen that a task is queued or running on its data. It blocks nothing: the task may not touch what the user edits.

- **Use:** `<ll-active-tasks [spaceId]="space.id" [kinds]="…" />` in the screen's action bar, with the kinds that change what the screen shows. Translations: `translation_import`, `translation_translate`; Assets: `asset_regen_metadata`. A new task kind gets a label (`TASK_KIND_LABELS`), a warning (`TASK_KIND_WARNINGS`) and the screens whose data it touches.
- **The pill:** hidden while nothing is active. Else the running task (else the first queued): a spinner, its name, its progress ("Writing 1,200 / 5,000", "Running" before the first report) and a thin bar; "+N queued" for the others.
- **The popover:** each active task, oldest first: name, status, its input ("en → de"), the bar, who started it and when, what it means for the data (`TASK_KIND_WARNINGS`: an import or Translate Locale "May overwrite … changed while it runs", in amber), and **View task** for the roles that may open its kind.
- **Data:** `TaskService.findActive(spaceId, kinds)` (live: read again on every `tasks` change event), with the space's `progress` events laid over the progress the server answered.

## Task Status Flow

```
queued → in_progress → finished
                     → error
```

## Services Used

| Service | Purpose |
|---------|---------|
| `TaskService` | Tasks (live), the `create<Kind>` helpers, `remove`, the download URL (`TaskController`) |
| `TaskLogService` | A task's logs (live; `TaskLogController`) |
| `TaskNotifierService` | The end of a task the user started, as a notification |
| `NotificationService` | Toasts |
