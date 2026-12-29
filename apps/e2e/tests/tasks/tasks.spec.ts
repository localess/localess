import type { Page } from '@playwright/test';

import { Shell } from '../pages/shell.page';
import { downloadOf, endedImport, keyValueFile, TASK_ENDS_WITHIN, type TaskDto } from '../pages/tasks';
import { TasksPage } from '../pages/tasks.page';
import { TranslationsPage } from '../pages/translations.page';
import type { AppApi } from '../support/app-api';
import { expect, test } from '../support/fixtures';

/** Starts a task through the App API and waits until it ended. */
async function ended(api: AppApi, spaceId: string, body: object): Promise<TaskDto> {
  const task = await api.send<TaskDto>('post', `/api/app/spaces/${spaceId}/tasks`, body);
  let current = task;
  await expect
    .poll(
      async () => {
        current = await api.get<TaskDto>(`/api/app/spaces/${spaceId}/tasks/${task.id}`);
        return current.status;
      },
      { timeout: TASK_ENDS_WITHIN },
    )
    .toMatch(/^(finished|error)$/);
  return current;
}

/** A user's Tasks page lists exactly these kinds (the list loads, then stays live: polled until it matches). */
async function expectKinds(page: Page, spaceId: string, expected: string[]): Promise<void> {
  const tasks = new TasksPage(page);
  await tasks.goto(spaceId);
  await expect.poll(async () => (await tasks.kinds()).sort()).toEqual(expected);
}

// The Tasks page is the history of a space's tasks. Tasks are started through the App API here (the screens that
// start them have their own specs: translations/import-export, translations/translate).
test.describe('Space → Tasks', () => {
  test('a finished import is listed, its file downloads again, shows its logs, and can be deleted', async ({ page, api, space }) => {
    await api.addLocale(space.id, 'de');
    const fileName = 'greetings-de.json';
    const task = await endedImport(api, space.id, fileName, { greeting: 'Hallo' });
    expect(task).toMatchObject({ status: 'finished', file: { name: fileName } });
    const tasks = new TasksPage(page);

    // The row: kind, status (by its name), file.
    await tasks.goto(space.id);
    const row = tasks.row(fileName);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Translation Import');
    await expect(tasks.status(row, 'Finished')).toBeVisible();

    // Its uploaded file from the row menu: the same one.
    const file = await downloadOf(page, async () => {
      await row.getByRole('button', { name: 'Actions', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Download uploaded file' }).click();
    });
    expect(file.name).toBe(fileName);
    expect(JSON.parse(file.buffer.toString('utf8'))).toEqual({ greeting: 'Hallo' });

    // The task's page: what it did, in its logs.
    await tasks.open(row);
    await expect(page.getByRole('heading', { name: 'Translation Import' })).toBeVisible();
    await expect(page.getByText('Finished', { exact: true })).toBeVisible();
    await expect(tasks.logs.filter({ hasText: 'info' }).first()).toBeVisible();

    // Delete: gone from the list (also after a reload) and from the API.
    await tasks.goto(space.id);
    await tasks.delete(tasks.row(fileName), task.id);
    await expect(tasks.row(fileName)).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('No tasks yet.', { exact: true })).toBeVisible();
    expect(await api.statusOf(`/api/app/spaces/${space.id}/tasks/${task.id}`)).toBe(404);
  });

  test('each role sees the imports it may start; an editor and a viewer have no Tasks link', async ({
    page,
    api,
    space,
    createUser,
    signInAs,
  }) => {
    await api.addLocale(space.id, 'de');
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    await endedImport(api, space.id, 'de.json', { greeting: 'Hallo' });
    await ended(api, space.id, { kind: 'asset_regen_metadata' });
    await ended(api, space.id, {
      kind: 'translation_translate',
      params: { type: 'translation-translate', sourceLocale: 'en', targetLocale: 'de', overwrite: false },
    });

    // Translate Locale and Regenerate Asset Metadata show only while they run, on Translations and Assets.
    await expectKinds(page, space.id, ['Translation Import']);
    const developer = await signInAs(await createUser({ role: 'developer' }));
    await expectKinds(developer, space.id, ['Translation Import']);
    // An editor starts no import.
    const editor = await signInAs(await createUser({ role: 'editor' }));
    await editor.goto(`/features/spaces/${space.id}/dashboard`);
    await expect(new Shell(editor).navLink('Translations')).toBeVisible();
    await expect(new Shell(editor).navLink('Tasks')).toHaveCount(0);

    // A viewer: no Tasks link, and the route sends them away.
    const viewer = await signInAs(await createUser({ role: 'viewer' }));
    await viewer.goto(`/features/spaces/${space.id}/dashboard`);
    const shell = new Shell(viewer);
    await expect(shell.navLink('Translations')).toBeVisible();
    await expect(shell.navLink('Tasks')).toHaveCount(0);
    await viewer.goto(`/features/spaces/${space.id}/tasks`);
    await expect(viewer).toHaveURL(/\/features\/welcome/);
  });

  test('search (id, file name) and the Status filter, on the server', async ({ page, api, space }) => {
    await api.addLocale(space.id, 'de');
    const good = await endedImport(api, space.id, 'greetings-de.json', { greeting: 'Hallo' });
    const other = await endedImport(api, space.id, 'farewells-de.json', { farewell: 'Tschüss' });
    const broken = await endedImport(api, space.id, 'broken-de.json', { 'trailing.': 'Bad' });
    expect([good.status, other.status, broken.status]).toEqual(['finished', 'finished', 'error']);
    const tasks = new TasksPage(page);

    // Pre-check: all three listed.
    await tasks.goto(space.id);
    await expect(tasks.rows).toHaveCount(3);

    // Search: part of a file name, any letter case; an id.
    await tasks.search('BROKEN');
    await expect(tasks.rows).toHaveCount(1);
    await expect(tasks.status(tasks.row('broken-de.json'), 'Error')).toBeVisible();
    await tasks.search(other.id);
    await expect(tasks.rows).toHaveCount(1);
    await expect(tasks.rows).toContainText('farewells-de.json');
    await tasks.search('');
    await expect(tasks.rows).toHaveCount(3);

    // Status: one, then a second one (either of them); Reset.
    await tasks.filterStatus('Error');
    await expect(tasks.rows).toHaveCount(1);
    await expect(tasks.rows).toContainText('broken-de.json');
    await tasks.filterStatus('Finished');
    await expect(tasks.rows).toHaveCount(3);
    await tasks.resetFilters();
    await expect(tasks.rows).toHaveCount(3);

    // Search and Status together: no match.
    await tasks.search('greetings');
    await tasks.filterStatus('Error');
    await expect(page.getByText('No tasks yet.', { exact: true })).toBeVisible();
  });
});

// A task runs long enough to be seen only on a large space: Translate Locale with overwrite on the 10,000 keys of
// the `translations_large` template runs for seconds (about 13 s on a developer machine).
test.describe('Space → active tasks in the action bar', () => {
  test.use({ spaceTemplate: 'translations_large' });

  test("everyone on the screen sees another user's running task until it ends; only who may open it gets a link", async ({
    page,
    api,
    space,
    createUser,
    signInAs,
  }) => {
    test.slow();
    const viewer = await signInAs(await createUser({ role: 'viewer' }));
    const indicator = (on: Page) => on.getByRole('button', { name: 'Active tasks: Translate Locale' });
    await new TranslationsPage(viewer).gotoWithoutPublish(space.id);
    await new TranslationsPage(page).goto(space.id);

    // Pre-check: nothing active.
    await expect(indicator(viewer)).toHaveCount(0);

    // Another user (the admin, through the API) starts Translate Locale over every German value.
    const task = await api.send<TaskDto>('post', `/api/app/spaces/${space.id}/tasks`, {
      kind: 'translation_translate',
      params: { type: 'translation-translate', sourceLocale: 'en', targetLocale: 'de', overwrite: true },
    });

    // The viewer sees it without a reload, with what it means for the values in front of them, and no link: a
    // viewer may not open a Translate Locale task.
    await expect(indicator(viewer)).toBeVisible();
    await indicator(viewer).click();
    await expect(viewer.getByText('May overwrite translations changed while it runs.', { exact: true })).toBeVisible();
    await expect(viewer.getByText('en → de')).toBeVisible();
    await expect(viewer.getByRole('link', { name: 'View task' })).toHaveCount(0);
    await viewer.keyboard.press('Escape');

    // The admin's popover links to the task.
    await indicator(page).click();
    await expect(page.getByRole('link', { name: 'View task' })).toHaveAttribute('href', `/features/spaces/${space.id}/tasks/${task.id}`);
    await page.keyboard.press('Escape');

    // When it ends, the indicator goes away by itself.
    await expect(indicator(viewer)).toHaveCount(0, { timeout: 120_000 });
    await expect(indicator(page)).toHaveCount(0);
    expect((await api.get<TaskDto>(`/api/app/spaces/${space.id}/tasks/${task.id}`)).status).toBe('finished');
  });

  test('a task of the same space waits: "+1 queued", the running one with its progress, each in the popover', async ({
    page,
    api,
    space,
  }) => {
    test.slow();
    const indicator = page.getByRole('button', { name: 'Active tasks: Translate Locale' });
    await new TranslationsPage(page).goto(space.id);
    await expect(page.getByRole('button', { name: /^Active tasks:/ })).toHaveCount(0);

    // Translate Locale over 10,000 values, then an import into the same space: it waits for the first.
    const translate = await api.send<TaskDto>('post', `/api/app/spaces/${space.id}/tasks`, {
      kind: 'translation_translate',
      params: { type: 'translation-translate', sourceLocale: 'en', targetLocale: 'de', overwrite: true },
    });
    const imported = await api.importTranslationsJson(space.id, 'de', keyValueFile('de.json', { 'e2e.waited': 'Gewartet' }));

    // The pill: the running task, its step and how far it got (from its progress events: Translating, then Writing,
    // the long step here as the stub provider translates at once; the keys with an English value), and the one waiting.
    await expect(indicator).toContainText('+1 queued');
    await expect(indicator).toContainText(/Writing [\d,]+ \/ [\d,]+/, { timeout: 30_000 });

    // The popover: both, the running one first, each with what it means for the data.
    await indicator.click();
    const entries = page.getByTestId('active-task');
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0)).toContainText('Translate Locale');
    await expect(entries.nth(0)).toContainText('Running');
    await expect(entries.nth(0)).toContainText('May overwrite translations changed while it runs.');
    await expect(entries.nth(1)).toContainText('Translation Import');
    await expect(entries.nth(1)).toContainText('Locale de (key-value JSON)');
    await expect(entries.nth(1)).toContainText('Queued');
    await expect(entries.nth(1)).toContainText('May overwrite translations changed while it runs.');
    await page.keyboard.press('Escape');

    // Both run, one after the other; then nothing is active.
    await expect(page.getByRole('button', { name: /^Active tasks:/ })).toHaveCount(0, { timeout: 120_000 });
    const ended = await Promise.all(
      [translate, imported].map(it =>
        api.get<TaskDto & { startedAt: string; finishedAt: string }>(`/api/app/spaces/${space.id}/tasks/${it.id}`),
      ),
    );
    expect(ended.map(it => it.status)).toEqual(['finished', 'finished']);
    // The import started only once Translate Locale had finished.
    expect(Date.parse(ended[1].startedAt)).toBeGreaterThanOrEqual(Date.parse(ended[0].finishedAt));
  });
});
