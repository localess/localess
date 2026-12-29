import { cancel, choose, closeDialog } from '../pages/dialogs';
import { chooseFile, downloadOf, dropFile, jsonFile } from '../pages/files';
import { TranslationsPage } from '../pages/translations.page';
import { expect, test } from '../support/fixtures';
import { translationCount, translationsByKey, withThreeLocales } from '../support/translations';

// An export downloads at once; an import shows what it would change, then saves it in one request. Every test follows
// pre-check (API) → action (UI) → post-check (the list, after a reload, the API). Space: English (default), German,
// Romanian.
test.describe('Translations → import and export', () => {
  test.beforeEach(async ({ api, space }) => {
    await withThreeLocales(api, space);
  });

  test('one locale downloads at once as flat JSON, its draft values, with or without the missing ones', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'nav.greeting', locales: { en: 'Hello', de: 'Hallo' } });
    await api.createTranslation(space.id, { key: 'nav.farewell', locales: { en: 'Bye' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);

    const form = await translations.openExportLocale('German');
    await expect(form.getByRole('radio', { name: 'Flat' })).toBeChecked();
    await expect(form.getByText('1 of 2 keys has a text in German.')).toBeVisible();
    const file = await downloadOf(page, () => form.getByRole('button', { name: 'Export 2 keys' }).click());

    // A key without a German value is there with an empty text, for a translator.
    expect(file.name).toMatch(/-de\.json$/);
    expect(JSON.parse(file.buffer.toString('utf8'))).toEqual({ 'nav.greeting': 'Hallo', 'nav.farewell': '' });

    const again = await translations.openExportLocale('German');
    await translations.exportWithoutMissing(again);
    const without = await downloadOf(page, () => again.getByRole('button', { name: 'Export 1 key' }).click());
    expect(JSON.parse(without.buffer.toString('utf8'))).toEqual({ 'nav.greeting': 'Hallo' });
  });

  test('a translator fills in some of the missing texts of an export: only those are imported', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    await api.createTranslation(space.id, { key: 'farewell', locales: { en: 'Bye' } });
    await api.createTranslation(space.id, { key: 'thanks', locales: { en: 'Thanks' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    const before = await translationsByKey(api, space.id);

    const exporting = await translations.openExportLocale('German');
    const file = await downloadOf(page, () => exporting.getByRole('button', { name: 'Export 3 keys' }).click());
    const texts = JSON.parse(file.buffer.toString('utf8')) as Record<string, string>;
    expect(texts).toEqual({ greeting: 'Hallo', farewell: '', thanks: '' });

    const form = await translations.openImport();
    await chooseFile(page, form, jsonFile(file.name, { ...texts, farewell: 'Tschüss' }));
    await translations.expectImportReview(form, { changed: '0', added: '1', created: '0', unchanged: '1' });
    await expect(form.getByText('1 key without a text is left out.')).toBeVisible();
    await translations.import(form, 'Import 1 value', '1 value added. Publish to make it live.');

    const after = await translationsByKey(api, space.id);
    expect(after.get('farewell')?.locales).toEqual({ en: 'Bye', de: 'Tschüss' });
    for (const key of ['greeting', 'thanks']) expect(after.get(key)).toEqual(before.get(key));
  });

  test('a nested export names the key it leaves out, and imports into another locale as it is', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'button', locales: { en: 'Button', de: 'Knopf' } });
    await api.createTranslation(space.id, { key: 'button.save', locales: { en: 'Save', de: 'Speichern' } });
    await api.createTranslation(space.id, { key: 'button.cancel.now', locales: { en: 'Cancel', de: 'Abbrechen' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);

    // Action 1: export nested.
    const exporting = await translations.openExportLocale('German');
    await expect(exporting.getByTestId('export-dropped')).toHaveCount(0);
    await translations.exportNested(exporting);
    await expect(exporting.getByTestId('export-dropped')).toHaveText(/a key that is both a text and a group\.\s*button\s*$/);
    const file = await downloadOf(page, () => exporting.getByRole('button', { name: 'Export' }).click());
    expect(JSON.parse(file.buffer.toString('utf8'))).toEqual({ button: { save: 'Speichern', cancel: { now: 'Abbrechen' } } });

    // Action 2: the downloaded file into Romanian. Its name says German: chosen for the user, who takes another one.
    const importing = await translations.openImport();
    await chooseFile(page, importing, file);
    await expect(importing.getByLabel('Locale')).toContainText('German');
    await expect(importing.getByText('Nothing to import: all 2 keys already have these German values.')).toBeVisible();
    await choose(page, importing.getByLabel('Locale'), 'Romanian');
    await translations.expectImportReview(importing, { changed: '0', added: '2', created: '0', unchanged: '0' });
    await translations.import(importing, 'Import 2 values', '2 values added. Publish to make them live.');

    // Post-check: the nested keys are the flat ones of the space.
    const after = await translationsByKey(api, space.id);
    expect(after.size).toBe(3);
    expect(after.get('button')?.locales).toEqual({ en: 'Button', de: 'Knopf' });
    expect(after.get('button.save')?.locales).toEqual({ en: 'Save', de: 'Speichern', ro: 'Speichern' });
    expect(after.get('button.cancel.now')?.locales).toEqual({ en: 'Cancel', de: 'Abbrechen', ro: 'Abbrechen' });
  });

  test('an import shows what changes, is new and stays, and saves it on Import only', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo', ro: 'Bună' } });
    await api.createTranslation(space.id, { key: 'same', locales: { en: 'Same', ro: 'La fel' } });
    await api.createTranslation(space.id, { key: 'farewell', locales: { en: 'Bye' } });
    const translations = new TranslationsPage(page);

    // Pre-check.
    await translations.goto(space.id);
    const before = await translationsByKey(api, space.id);
    expect(before.size).toBe(3);

    // Action 1: `ro.json` names its locale (chosen for the user). The review, then Cancel.
    const file = jsonFile('ro.json', { greeting: 'Salut', same: 'La fel', 'new.key': 'Nou', farewell: 'Pa' });
    let form = await translations.openImport();
    await expect(form.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
    await chooseFile(page, form, file);
    await expect(form.getByLabel('Locale')).toContainText('Romanian');
    await translations.expectImportReview(form, { changed: '1', added: '1', created: '1', unchanged: '1' });
    await expect(await translations.importRows(form, 'Changed')).toHaveText([/^\s*greeting\s*Bună\s*Salut\s*$/]);
    // A text the key lacked, and a key the space lacked: a typo in a key shows.
    await expect(await translations.importRows(form, 'New text')).toHaveText([/farewell\s*Pa/]);
    await expect(await translations.importRows(form, 'New key')).toHaveText([/new\.key\s*Nou/]);
    await expect(form.getByText("The space doesn't have this key yet: the import creates it.")).toBeVisible();
    await expect(await translations.importRows(form, 'Unchanged')).toHaveText([/same\s*La fel/]);
    await cancel(form);
    expect(await translationsByKey(api, space.id)).toEqual(before);

    // Action 2: the same file, imported.
    form = await translations.openImport();
    await chooseFile(page, form, file);
    await translations.import(form, 'Import 3 values', '2 values added, 1 replaced. Publish to make them live.');

    // Post-check: the list shows the new key at once and after a reload; the other locales and keys are as they were.
    await expect(translations.item('new.key')).toBeVisible();
    await page.reload();
    await expect(translations.item('new.key')).toBeVisible();
    const after = await translationsByKey(api, space.id);
    expect(after.size).toBe(4);
    expect(after.get('greeting')?.locales).toEqual({ en: 'Hello', de: 'Hallo', ro: 'Salut' });
    expect(after.get('new.key')?.locales).toEqual({ ro: 'Nou' });
    expect(after.get('farewell')?.locales).toEqual({ en: 'Bye', ro: 'Pa' });
    expect(after.get('same')).toEqual(before.get('same'));
  });

  test('without "Replace existing values", only the new values are imported', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);

    const form = await translations.openImport();
    await chooseFile(page, form, jsonFile('de.json', { greeting: 'Guten Tag', 'new.key': 'Neu' }));
    await expect(form.getByRole('button', { name: 'Import 2 values', exact: true })).toBeEnabled();
    const replace = form.getByRole('checkbox', { name: 'Replace existing values' });
    await expect(replace).toBeChecked();
    const row = (await translations.importRows(form, 'Changed')).first();
    await expect(row.locator('del')).toHaveText('Hallo');
    await replace.click();
    await expect(replace).not.toBeChecked();
    await expect(form.getByText('The changed key keeps the value it has.')).toBeVisible();
    // Now the text of the file is the one that goes.
    await expect(row.locator('del')).toHaveText('Guten Tag');
    await expect(row.getByText('Hallo', { exact: true })).toBeVisible();
    await translations.import(form, 'Import 1 value', '1 value added. Publish to make it live.');

    const after = await translationsByKey(api, space.id);
    expect(after.get('greeting')?.locales).toEqual({ en: 'Hello', de: 'Hallo' });
    expect(after.get('new.key')?.locales).toEqual({ de: 'Neu' });
  });

  test('a lost placeholder is shown before the import, and does not stop it', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'aa.first', locales: { en: 'First', de: 'Erster' } });
    await api.createTranslation(space.id, { key: 'pay', locales: { en: 'Pay {amount} now', de: 'Jetzt {amount} zahlen' } });
    await api.createTranslation(space.id, { key: 'welcome', locales: { en: 'Hi {{name}}' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);

    const form = await translations.openImport();
    const file = jsonFile('de.json', { 'aa.first': 'Als Erstes', pay: 'Zahle {amuont}', welcome: 'Hallo {{name}}' });
    await chooseFile(page, form, file);
    const warning = form.getByTestId('import-placeholders');
    await expect(warning).toContainText("1 text doesn't have the same placeholders as the original.");
    // First in its list, before the file's order.
    await expect(await translations.importRows(form, 'Changed')).toHaveText([
      /pay.*\{amount\} is missing\.\s*\{amuont\} is not in the original\./s,
      /aa\.first/,
    ]);

    // Corrected in the file: no warning. The first file again: imported all the same.
    await chooseFile(page, form, jsonFile('de.json', { pay: 'Zahle {amount}' }), 'Change');
    await translations.expectImportReview(form, { changed: '1', added: '0', created: '0', unchanged: '0' });
    await expect(warning).toHaveCount(0);
    await chooseFile(page, form, file, 'Change');
    await expect(warning).toBeVisible();
    await translations.import(form, 'Import 3 values', '1 value added, 2 replaced. Publish to make them live.');
    expect((await translationsByKey(api, space.id)).get('pay')?.locales.de).toBe('Zahle {amuont}');
  });

  test('a file with mistakes: all of them listed, nothing imported until a corrected one is chosen', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    const translations = new TranslationsPage(page);

    // Pre-check.
    await translations.goto(space.id);
    const before = await translationsByKey(api, space.id);

    // Action 1: a valid change, a number, a key twice (flat and nested) and a new key against the key rule.
    const form = await translations.openImport();
    const bad = { greeting: 'Hi', total: 5, 'nav.home': 'Home', nav: { home: 'Start' }, 'trailing.': 'Bad' };
    await chooseFile(page, form, jsonFile('en.json', bad));
    await expect(form.getByRole('alert')).toHaveText(/3 problems\.\s+Nothing can be imported until they are fixed in the file\./);
    await expect(form.getByRole('list', { name: 'Problems' }).getByRole('listitem')).toHaveText([
      /total\s*The value is a number, not a text\./,
      /nav\.home\s*The key is in the file twice, flat and nested\./,
      /trailing\.\s*A new key starts with a letter/,
    ]);
    await expect(form.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
    expect(await translationsByKey(api, space.id)).toEqual(before);

    // Action 2: the corrected file, of the same name.
    await chooseFile(page, form, jsonFile('en.json', { greeting: 'Hi', nav: { home: 'Start' } }), 'Change');
    await expect(form.getByRole('alert')).toHaveCount(0);
    await translations.import(form, 'Import 2 values', '1 value added, 1 replaced. Publish to make them live.');
    const after = await translationsByKey(api, space.id);
    expect([...after.keys()].sort()).toEqual(['greeting', 'nav.home']);
    expect(after.get('greeting')?.locales.en).toBe('Hi');
  });

  test('a file that changes nothing, of another type, over 5 MB, or without a locale is not imported', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    const before = await translationsByKey(api, space.id);
    const form = await translations.openImport();
    const importButton = form.getByRole('button', { name: /^Import/ });

    // A zip too: the exports of earlier versions are no longer read.
    await chooseFile(page, form, { name: 'site.localess.zip', mimeType: 'application/zip', buffer: Buffer.from('PK') });
    await expect(form.getByRole('alert')).toHaveText('Expected a JSON file (*.json).');
    await expect(importButton).toBeDisabled();

    const large = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`large.k${i}`, 'x'.repeat(9000)]));
    await chooseFile(page, form, jsonFile('de.json', large), 'Change');
    await expect(form.getByRole('alert')).toContainText('The file is larger than 5 MB. Import it with the Localess CLI');
    await expect(importButton).toBeDisabled();

    // A JSON whose name is no locale of the space: the user chooses one.
    await chooseFile(page, form, jsonFile('strings.json', { greeting: 'Hallo' }), 'Change');
    await expect(form.getByRole('alert')).toHaveCount(0);
    await expect(importButton).toBeDisabled();
    const hint = form.getByText('Choose the locale of this file to see what it changes.');
    await expect(hint).toBeVisible();
    await choose(page, form.getByLabel('Locale'), 'English');
    await expect(hint).toHaveCount(0);
    await expect(importButton).toHaveText(/Import 1 value/);
    await choose(page, form.getByLabel('Locale'), 'German');
    await expect(form.getByText('Nothing to import: its key already has this German value.')).toBeVisible();
    await expect(importButton).toHaveCount(0);

    await closeDialog(form);
    await expect(form).toBeHidden();
    expect(await translationsByKey(api, space.id)).toEqual(before);
  });

  test('a file dropped on the dialog is taken, also when it has one already', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    const form = await translations.openImport();

    expect(await dropFile(form.getByText('or drop a JSON file here, up to 5 MB'), jsonFile('en.json', { greeting: 'Hi' }))).toBe(true);
    await expect(form.getByText('en.json', { exact: true })).toBeVisible();
    await expect(form.getByLabel('Locale')).toContainText('English');

    // Away from the first drop area, which is gone: on the title.
    expect(await dropFile(form.getByRole('heading'), jsonFile('de.json', { greeting: 'Servus' }))).toBe(true);
    await expect(form.getByText('de.json', { exact: true })).toBeVisible();
    await translations.expectImportReview(form, { changed: '1', added: '0', created: '0', unchanged: '0' });
    await translations.import(form, 'Import 1 value', '1 value replaced. Publish to make it live.');
    expect((await translationsByKey(api, space.id)).get('greeting')?.locales).toEqual({ en: 'Hello', de: 'Servus' });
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

test.describe('Translations → import and export of a large space', () => {
  test.use({ spaceTemplate: 'translations_large' });

  test('10,000 keys exported, changed and imported again in one go; the review loads as it is scrolled', async ({ page, api, space }) => {
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    const total = await translationCount(api, space.id);

    const exporting = await translations.openExportLocale('English');
    await translations.exportWithoutMissing(exporting);
    const file = await downloadOf(page, () => exporting.getByRole('button', { name: 'Export' }).click());
    const values = JSON.parse(file.buffer.toString('utf8')) as Record<string, string>;
    const keys = Object.keys(values);
    expect(keys.length).toBeGreaterThan(9000);
    const changed = Object.fromEntries(keys.map(key => [key, `${values[key]} (new)`]));

    const form = await translations.openImport();
    await chooseFile(page, form, jsonFile('en.json', { ...changed, 'import.added': 'Added' }));
    const count = keys.length.toLocaleString('en-US');
    await translations.expectImportReview(form, { changed: count, added: '0', created: '1', unchanged: '0' });
    const rows = await translations.importRows(form, 'Changed');
    // 100 rows and "and … more"; the next ones come as its end is reached.
    await expect(rows).toHaveCount(101);
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(201);

    await translations.import(
      form,
      `Import ${(keys.length + 1).toLocaleString('en-US')} values`,
      `1 value added, ${count} replaced. Publish to make them live.`,
    );
    expect(await translationCount(api, space.id)).toBe(total + 1);
    const [first, last] = [keys[0], keys[keys.length - 1]];
    for (const key of [first, last]) {
      const { items } = await api.get<{ items: { key: string; locales: Record<string, string> }[] }>(
        `/api/app/spaces/${space.id}/translations?key=${encodeURIComponent(key)}`,
      );
      expect(items.map(it => it.locales.en)).toEqual([`${values[key]} (new)`]);
    }
  });
});
