import { expectToast } from '../pages/notifications';
import { Shell } from '../pages/shell.page';
import { TranslationsPage } from '../pages/translations.page';
import { expect, test } from '../support/fixtures';
import { stubTranslation, translationsByKey, withThreeLocales } from '../support/translations';

// Machine translation runs on the server's stub provider (LOCALESS_TRANSLATE_PROVIDER=stub): "Hello" from English to
// German is "Hello : en -> de". Pre-check → action (UI) → post-check (editor, API). Space: English, German, Romanian.
test.describe('Translations → machine translation', () => {
  test.beforeEach(async ({ api, space }) => {
    await withThreeLocales(api, space);
  });

  test('translates one value into German and Romanian; it is saved only with Save', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    const translations = new TranslationsPage(page);

    // Pre-check: English only.
    await translations.goto(space.id);
    await translations.select('greeting');

    for (const [name, id] of [
      ['German', 'de'],
      ['Romanian', 'ro'],
    ] as const) {
      // Action
      await translations.selectTargetLocale(name);
      await expect(translations.valueEditor).toHaveValue('');
      await translations.translateButton.click();
      await expectToast(page, 'Translated');

      // Post-check: in the editor, not yet stored; stored after Save.
      await expect(translations.valueEditor).toHaveValue(stubTranslation('Hello', 'en', id));
      expect((await translationsByKey(api, space.id)).get('greeting')?.locales[id]).toBeUndefined();
      await translations.saveValueButton.click();
      // The toast can still be the previous locale's: the API is the proof.
      await expect
        .poll(async () => (await translationsByKey(api, space.id)).get('greeting')?.locales[id])
        .toBe(stubTranslation('Hello', 'en', id));
    }
  });

  test('translates from another source locale', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    const translations = new TranslationsPage(page);

    // Pre-check
    await translations.goto(space.id);
    await translations.select('greeting');
    expect((await translationsByKey(api, space.id)).get('greeting')?.locales).toEqual({ en: 'Hello', de: 'Hallo' });

    // Action: German → Romanian, then Save.
    await translations.selectSourceLocale('German');
    await translations.selectTargetLocale('Romanian');
    await translations.translateButton.click();

    // Post-check: translated from German (not English); stored with Save, the other locales unchanged.
    await expect(translations.valueEditor).toHaveValue(stubTranslation('Hallo', 'de', 'ro'));
    expect((await translationsByKey(api, space.id)).get('greeting')?.locales.ro).toBeUndefined();
    await translations.saveValueButton.click();
    await expect
      .poll(async () => (await translationsByKey(api, space.id)).get('greeting')?.locales)
      .toEqual({ en: 'Hello', de: 'Hallo', ro: stubTranslation('Hallo', 'de', 'ro') });
  });

  test('a text with other placeholders than the original: a warning while typing, and Save still works', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello {name}', de: 'Hallo {name}' } });
    const translations = new TranslationsPage(page);

    // Pre-check: the same placeholders, no warning.
    await translations.goto(space.id);
    await translations.select('greeting');
    await translations.selectTargetLocale('German');
    await expect(translations.valueEditor).toHaveValue('Hallo {name}');
    await expect(translations.placeholderWarning).toBeEmpty();

    // Action → post-check: the warning comes and goes with the text.
    await translations.valueEditor.fill('Hallo {Name}');
    await expect(translations.placeholderWarning).toHaveText(/\{name\} is missing\.\s*\{Name\} is not in the original\./);
    await translations.valueEditor.fill('Guten Tag {name}');
    await expect(translations.placeholderWarning).toBeEmpty();

    // Action → post-check: saved with a changed one; the warning is there again after a reload.
    await translations.valueEditor.fill('Hallo');
    await translations.saveValueButton.click();
    await expectToast(page, 'Translation has been updated.');
    expect((await translationsByKey(api, space.id)).get('greeting')?.locales.de).toBe('Hallo');
    await page.reload();
    await translations.select('greeting');
    await translations.selectTargetLocale('German');
    await expect(translations.placeholderWarning).toHaveText(/^\s*\{name\} is missing\.\s*$/);
  });

  test('"Translate Locale" lists the texts with changed placeholders; each opens in the editor', async ({ page, api, space }) => {
    // Translated from German, which lost them: the stub provider changes none itself.
    await api.createTranslation(space.id, { key: 'cart.items', locales: { en: '{count} items', de: 'Artikel' } });
    await api.createTranslation(space.id, { key: 'home.greeting', locales: { en: 'Hello {name}', de: 'Hallo {Name}' } });
    await api.createTranslation(space.id, { key: 'home.title', locales: { en: 'Hi {name}', de: 'Hi {name}' } });
    const translations = new TranslationsPage(page);

    // Pre-check: nothing in Romanian, nothing in the header.
    await translations.goto(space.id);
    await expect(translations.translateLocalePill).toHaveCount(0);

    // Action
    await translations.translateLocale('German', 'Romanian', false);

    // Post-check: all three saved, two to check with what changed.
    await expectToast(page, 'Translate Locale finished: 3 keys translated and saved, 2 to check.');
    expect((await translationsByKey(api, space.id)).get('cart.items')?.locales.ro).toBe(stubTranslation('Artikel', 'de', 'ro'));
    await expect(translations.translateLocalePill).toContainText('2 to check');
    const items = await translations.textsToCheck();
    await expect(items).toHaveCount(2);
    await expect(items.filter({ hasText: 'cart.items' })).toContainText('{count} is missing.');
    await expect(items.filter({ hasText: 'home.greeting' })).toContainText('{Name} is not in the original.');

    // Action → post-check: a key opens in Romanian, with its warning; the list is still there.
    await items.getByRole('link', { name: 'home.greeting', exact: true }).click();
    await expect(translations.detail('Key')).toContainText('home.greeting');
    await expect(translations.valueEditor).toHaveValue(stubTranslation('Hallo {Name}', 'de', 'ro'));
    await expect(translations.placeholderWarning).toContainText('{name} is missing.');
    await expect(page).toHaveURL(/\/translations$/);

    // The same from another page of the app.
    await new Shell(page).navLink('Schemas').click();
    await expect(page).toHaveURL(/\/schemas/);
    await (await translations.textsToCheck()).getByRole('link', { name: 'cart.items', exact: true }).click();
    await expect(translations.detail('Key')).toContainText('cart.items');
    await expect(translations.valueEditor).toHaveValue(stubTranslation('Artikel', 'de', 'ro'));

    // Dismiss: gone.
    await translations.translateLocalePill.click();
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(translations.translateLocalePill).toHaveCount(0);
  });

  test('can not translate a locale into itself', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    await translations.select('greeting');

    // Source and target both English (the default).
    await expect(translations.translateButton).toBeDisabled();
    await translations.selectTargetLocale('German');
    await expect(translations.translateButton).toBeEnabled();
  });

  test('a link to a key opens that key, not one that differs only in letter case', async ({ page, api, space }) => {
    // The dialogs refuse such a pair, the API takes it.
    await api.createTranslation(space.id, { key: 'Greeting', locales: { en: 'Hello', de: 'Gross' } });
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'klein' } });
    const translations = new TranslationsPage(page);

    for (const [key, value] of [
      ['greeting', 'klein'],
      ['Greeting', 'Gross'],
    ]) {
      await page.goto(`/features/spaces/${space.id}/translations?key=${key}&locale=de`);
      await expect(translations.valueEditor).toHaveValue(value);
      await expect(translations.detail('Key')).toContainText(key);
    }

    // Another letter case than both: no such key (the page then selects its first one, as without a link).
    await page.goto(`/features/spaces/${space.id}/translations?key=GREETING&locale=de`);
    await expectToast(page, 'The key "GREETING" no longer exists.');
  });

  test('"Translate Locale" fills only the missing values, unless asked to overwrite', async ({ page, api, space }) => {
    await api.createTranslation(space.id, { key: 'has.romanian', locales: { en: 'Yes', ro: 'Da (manual)' } });
    await api.createTranslation(space.id, { key: 'no.romanian.one', locales: { en: 'One' } });
    await api.createTranslation(space.id, { key: 'no.romanian.two', locales: { en: 'Two' } });
    const translations = new TranslationsPage(page);

    // Pre-check: Romanian on one key of three.
    await translations.goto(space.id);
    let all = await translationsByKey(api, space.id);
    expect([...all.values()].filter(it => it.locales.ro)).toHaveLength(1);

    // Action 1: English → Romanian, no overwrite. Post-check: the two missing ones filled, the manual one kept.
    await translations.translateLocale('English', 'Romanian', false);
    await expectToast(page, 'Translate Locale finished: 2 keys translated and saved.');
    all = await translationsByKey(api, space.id);
    expect(all.get('has.romanian')?.locales.ro).toBe('Da (manual)');
    expect(all.get('no.romanian.one')?.locales.ro).toBe(stubTranslation('One', 'en', 'ro'));
    expect(all.get('no.romanian.two')?.locales.ro).toBe(stubTranslation('Two', 'en', 'ro'));
    expect(all.get('no.romanian.one')?.locales.de).toBeUndefined();

    // Action 2: again, nothing is missing any more. Post-check: nothing changed.
    const afterFirst = await translationsByKey(api, space.id);
    await translations.translateLocale('English', 'Romanian', false);
    await expectToast(page, 'Nothing to translate: every key already has a translation.');
    expect(await translationsByKey(api, space.id)).toEqual(afterFirst);

    // Action 3: with overwrite. Post-check: all three replaced.
    await translations.translateLocale('English', 'Romanian', true);
    await expectToast(page, 'Translate Locale finished: 3 keys translated and saved.');
    all = await translationsByKey(api, space.id);
    expect(all.get('has.romanian')?.locales.ro).toBe(stubTranslation('Yes', 'en', 'ro'));

    // Post-check: nothing left in the header, and the list shows them in Romanian.
    await expect(translations.translateLocalePill).toHaveCount(0);
    await translations.filterLocale('Romanian');
    await expect(translations.valueOf('no.romanian.two')).toHaveText(stubTranslation('Two', 'en', 'ro'));
  });
});

// Long enough to be seen and cancelled: the 10,000 keys of the `translations_large` template, 50 a step.
test.describe('Translations → a long Translate Locale', () => {
  test.use({ spaceTemplate: 'translations_large' });

  test('goes on while the user opens other pages; Cancel stops it, and what was translated stays', async ({ page, api, space }) => {
    test.slow();
    const translations = new TranslationsPage(page);
    // The German values the stub provider wrote, counted by the server.
    const machineTranslated = `/api/app/spaces/${space.id}/translations?size=1&locale=de&search=${encodeURIComponent(' : en -> de')}`;
    const translated = async () => (await api.get<{ total: number }>(machineTranslated)).total;

    // Pre-check: nothing machine-translated, nothing running.
    await translations.goto(space.id);
    expect(await translated()).toBe(0);
    await expect(translations.translateLocalePill).toHaveCount(0);

    // Action: over every German value; it can't be started twice.
    await translations.translateLocale('English', 'German', true);
    await expect(translations.translateLocalePill).toContainText(/[\d,]+ \/ [\d,]+/);
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('menuitem', { name: 'Translate Locale' })).toBeDisabled();
    await page.keyboard.press('Escape');

    // Another page of the app: it goes on there.
    await new Shell(page).navLink('Schemas').click();
    await expect(page).toHaveURL(/\/schemas/);
    const before = await translated();
    await expect.poll(translated).toBeGreaterThan(before);

    // Cancel: it ends, and says how many are saved.
    await translations.translateLocalePill.click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(translations.translateLocalePill).toHaveCount(0);
    const toast = page.getByText(/Translate Locale cancelled: [\d,]+ keys translated and saved\./);
    await expect(toast).toBeVisible();
    const saved = Number((await toast.innerText()).replace(/\D/g, ''));

    // Post-check: exactly those, and no more after a reload.
    expect(saved).toBeGreaterThan(0);
    expect(await translated()).toBe(saved);
    await translations.goto(space.id);
    await expect(translations.translateLocalePill).toHaveCount(0);
    expect(await translated()).toBe(saved);
  });
});
