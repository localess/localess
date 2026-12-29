import { choose } from '../pages/dialogs';
import { chooseFile, clickToastAction, downloadOf, endedTask, expectTaskToast, keyValueFile, type TaskDto, tasksOf } from '../pages/tasks';
import { TasksPage } from '../pages/tasks.page';
import { TranslationsPage } from '../pages/translations.page';
import { expect, test } from '../support/fixtures';
import { translationsByKey, withThreeLocales } from '../support/translations';

// An export downloads at once; an import runs as a task: starting it says so, its end is a toast with View. Every test
// follows pre-check (API) → action (UI) → post-check (the list, after a reload, the API). Space: English (default),
// German, Romanian.
test.describe('Translations → import and export', () => {
  test.beforeEach(async ({ api, space }) => {
    await withThreeLocales(api, space);
  });

  test('one locale downloads at once as key-value JSON, its draft values only', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    await api.createTranslation(space.id, { key: 'farewell', locales: { en: 'Bye' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);

    const form = await translations.openExportLocale('German');
    const file = await downloadOf(page, () => form.getByRole('button', { name: 'Export' }).click());

    // A key without a German value is left out; no task is started for it.
    expect(file.name).toMatch(/\.json$/);
    expect(JSON.parse(file.buffer.toString('utf8'))).toEqual({ greeting: 'Hallo' });
    expect((await api.get<{ items: TaskDto[] }>(`/api/app/spaces/${space.id}/tasks`)).items).toEqual([]);
  });

  test('a key-value JSON fills one locale: missing keys added, others untouched', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo', ro: 'Bună' } });
    await api.createTranslation(space.id, { key: 'farewell', locales: { en: 'Bye' } });
    const translations = new TranslationsPage(page);

    // Pre-check.
    await translations.goto(space.id);
    const before = await translationsByKey(api, space.id);
    expect(before.size).toBe(2);

    // Action: `ro.json` names its locale (chosen for the user).
    const form = await translations.openImport();
    await chooseFile(page, form, keyValueFile('ro.json', { greeting: 'Salut', 'new.key': 'Nou' }));
    await expect(form.getByLabel('Locale')).toContainText('Romanian');
    await translations.startImport(form);
    await expectTaskToast(page, 'Translation Import finished');

    // Post-check: Romanian updated and the new key added; the other locales and keys as they were.
    await page.reload();
    await expect(translations.item('new.key')).toBeVisible();
    const after = await translationsByKey(api, space.id);
    expect(after.size).toBe(3);
    expect(after.get('greeting')?.locales).toEqual({ en: 'Hello', de: 'Hallo', ro: 'Salut' });
    expect(after.get('new.key')?.locales).toEqual({ ro: 'Nou' });
    expect(after.get('farewell')).toEqual(before.get('farewell'));
  });

  test('an import with an invalid key fails, says why on the task page, and writes nothing', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    const translations = new TranslationsPage(page);

    // Pre-check.
    await translations.goto(space.id);
    const before = await translationsByKey(api, space.id);

    // Action: one valid key, one with a trailing dot.
    const form = await translations.openImport();
    await chooseFile(page, form, keyValueFile('en.json', { greeting: 'Hi', 'fine.key': 'Fine', 'trailing.': 'Bad' }));
    await translations.startImport(form);
    await clickToastAction(page, 'Translation Import failed', 'View');

    // Post-check: the task page says why, by line; nothing written, also not the valid values.
    const tasks = new TasksPage(page);
    await expect(page.getByRole('heading', { name: 'Translation Import' })).toBeVisible();
    await expect(page.getByText('Error', { exact: true })).toBeVisible();
    await expect(tasks.logs.filter({ hasText: 'The file has 1 problem.' })).toHaveCount(1);
    await expect(tasks.logs.filter({ hasText: 'trailing.: invalid key' })).toHaveCount(1);
    expect((await endedTask(api, space.id, 'translation_import')).status).toBe('error');
    expect(await translationsByKey(api, space.id)).toEqual(before);
  });

  test('the dialog refuses a file of another type, and one until its locale is chosen', async ({ page, api, space }) => {
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    const form = await translations.openImport();
    const importButton = form.getByRole('button', { name: 'Import' });

    // A zip too: the exports of earlier versions are no longer read.
    await chooseFile(page, form, { name: 'site.localess.zip', mimeType: 'application/zip', buffer: Buffer.from('PK') });
    await expect(form.getByText('Expected a key-value JSON file (*.json).', { exact: true })).toBeVisible();
    await expect(importButton).toBeDisabled();

    // A JSON whose name is no locale of the space: the user chooses one.
    await chooseFile(page, form, keyValueFile('strings.json', { greeting: 'Hello' }));
    await expect(importButton).toBeDisabled();
    await choose(page, form.getByLabel('Locale'), /^German/);
    await expect(importButton).toBeEnabled();

    // Cancel starts nothing.
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toBeHidden();
    expect(await tasksOf(api, space.id, 'translation_import')).toEqual([]);
    expect((await translationsByKey(api, space.id)).size).toBe(0);
  });

  test('import and export are for developers and up: an editor only translates', async ({ api, space, createUser, signInAs }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    const editor = await signInAs(await createUser({ role: 'editor' }));
    const developer = await signInAs(await createUser({ role: 'developer' }));

    const asEditor = new TranslationsPage(editor);
    await asEditor.goto(space.id);
    const editorItems = await asEditor.moreMenuItems();
    expect(editorItems).toContain('Translate Locale');
    expect(editorItems).not.toContain('Import');
    expect(editorItems).not.toContain('Export');

    const asDeveloper = new TranslationsPage(developer);
    await asDeveloper.goto(space.id);
    expect(await asDeveloper.moreMenuItems()).toEqual(expect.arrayContaining(['Translate Locale', 'Import', 'Export']));
  });
});
