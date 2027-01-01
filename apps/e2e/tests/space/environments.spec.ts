import { cancel } from '../pages/dialogs';
import { EnvironmentsPage } from '../pages/environments.page';
import type { AppApi } from '../support/app-api';
import { expect, test } from '../support/fixtures';

async function stored(api: AppApi, spaceId: string): Promise<{ name: string; url: string }[]> {
  return (await api.findSpaceEnvironments(spaceId)).map(({ name, url }) => ({ name, url }));
}

test.describe('Space settings → Visual Editor environments', () => {
  test('adds an environment: the first one is the default', async ({ page, api, space }) => {
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    await expect(page.getByText('No environments yet.')).toBeVisible();
    expect(await stored(api, space.id)).toEqual([]);

    await environments.add({ name: 'Staging', url: 'https://staging.example.com/' });

    await expect(environments.item('Staging')).toContainText('https://staging.example.com/');
    await expect(environments.item('Staging')).toContainText('(default)');
    expect(await stored(api, space.id)).toEqual([{ name: 'Staging', url: 'https://staging.example.com/' }]);
    await page.reload();
    await expect(environments.item('Staging')).toBeVisible();
  });

  test('takes a name of 2 to 50 characters, a longer one can be typed no further', async ({ page, api, space }) => {
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    expect(await stored(api, space.id)).toEqual([]);

    await environments.add({ name: 'QA', url: 'https://qa.example.com/' });
    const longest = 'n'.repeat(50);
    await environments.edit('QA', { name: longest, url: 'https://qa.example.com/' });

    // The field stops at 50, as it says.
    const form = await environments.openEdit(longest, { name: `${longest}n`, url: 'https://qa.example.com/' });
    await expect(form.getByText('50/50')).toBeVisible();
    await cancel(form);

    await page.reload();
    await expect(environments.item(longest)).toBeVisible();
    expect(await stored(api, space.id)).toEqual([{ name: longest, url: 'https://qa.example.com/' }]);
  });

  test('takes a long URL with both placeholders and a token', async ({ page, api, space }) => {
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    expect(await stored(api, space.id)).toEqual([]);

    const url = 'https://preview.example.com/{locale}/{slug}?path={slug}&lang={locale}&token='.padEnd(600, 't');
    await environments.add({ name: 'Preview', url });

    await expect(environments.item('Preview')).toContainText(url);
    await page.reload();
    await expect(environments.item('Preview')).toContainText(url);
    expect(await stored(api, space.id)).toEqual([{ name: 'Preview', url }]);
  });

  test('the buttons insert the placeholders at the cursor; the page opens for the document and locale', async ({ page, api, space }) => {
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    expect(await stored(api, space.id)).toEqual([]);

    const form = await environments.openAdd({ name: 'Preview', url: 'https://preview.example.com/' });
    const url = form.getByLabel('URL', { exact: true });
    await form.getByRole('button', { name: 'Insert {locale}' }).click();
    await url.pressSequentially('/');
    await form.getByRole('button', { name: 'Insert {slug}' }).click();
    await url.pressSequentially('?draft=1');
    await expect(url).toHaveValue('https://preview.example.com/{locale}/{slug}?draft=1');
    await expect(form.getByText('https://preview.example.com/de/blog/hello?draft=1')).toBeVisible();
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();

    await expect(environments.item('Preview')).toContainText('https://preview.example.com/{locale}/{slug}?draft=1');
    await page.reload();
    await expect(environments.item('Preview')).toContainText('https://preview.example.com/de/blog/hello?draft=1');
    expect(await stored(api, space.id)).toEqual([{ name: 'Preview', url: 'https://preview.example.com/{locale}/{slug}?draft=1' }]);
  });

  test('a placeholder of an older version opens nothing: the list says so, and the dialog asks to change it', async ({
    page,
    api,
    space,
  }) => {
    // The server takes any; before 5.4.0 the dialog did too.
    await api.addEnvironment(space.id, { name: 'Old', url: 'https://old.example.com/{locale/}news/{slug}' });
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    await expect(environments.item('Old')).toContainText('Opens nothing: unknown placeholder {locale/}. Edit the URL.');

    const form = await environments.openEdit('Old');
    await expect(form.getByText('Unknown placeholder {locale/}. Use {locale} and {slug}.')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await cancel(form);
    await environments.edit('Old', { name: 'Old', url: 'https://old.example.com/{locale}/{slug}' });

    await expect(environments.item('Old')).toContainText('https://old.example.com/de/blog/hello');
    expect(await stored(api, space.id)).toEqual([{ name: 'Old', url: 'https://old.example.com/{locale}/{slug}' }]);
  });

  test('edits an environment', async ({ page, api, space }) => {
    await api.addEnvironment(space.id, { name: 'Staging', url: 'https://staging.example.com/' });
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    await expect(environments.item('Staging')).toBeVisible();

    await environments.edit('Staging', { name: 'Production', url: 'https://www.example.com/{locale}/{slug}' });

    await expect(environments.item('Production')).toContainText('https://www.example.com/{locale}/{slug}');
    await expect(environments.item('Staging')).toHaveCount(0);
    expect(await stored(api, space.id)).toEqual([{ name: 'Production', url: 'https://www.example.com/{locale}/{slug}' }]);
    await page.reload();
    await expect(environments.item('Production')).toBeVisible();
  });

  test('removes an environment', async ({ page, api, space }) => {
    await api.addEnvironment(space.id, { name: 'Staging', url: 'https://staging.example.com/' });
    await api.addEnvironment(space.id, { name: 'Production', url: 'https://www.example.com/' });
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    await expect(environments.items()).toHaveCount(2);

    await environments.delete('Staging');

    await expect(environments.item('Staging')).toHaveCount(0);
    // The next one becomes the default.
    await expect(environments.item('Production')).toContainText('(default)');
    expect(await stored(api, space.id)).toEqual([{ name: 'Production', url: 'https://www.example.com/' }]);

    await environments.delete('Production');

    await expect(environments.items()).toHaveCount(0);
    expect(await stored(api, space.id)).toEqual([]);
    await page.reload();
    await expect(page.getByText('No environments yet.')).toBeVisible();
  });

  test("searches and sorts on the server; the default stays the first in the space's order", async ({ page, api, space }) => {
    await api.addEnvironment(space.id, { name: 'Production', url: 'https://www.example.com/' });
    await api.addEnvironment(space.id, { name: 'Staging', url: 'https://staging.example.com/' });
    await api.addEnvironment(space.id, { name: 'Local', url: 'http://localhost:4200/' });
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    await expect.poll(() => environments.names()).toEqual(['Production', 'Staging', 'Local']);

    // By the URL: the two on example.com.
    await environments.search('EXAMPLE.com');
    await expect.poll(() => environments.names()).toEqual(['Production', 'Staging']);
    await environments.search('');

    await environments.sortBy('Name');
    await expect.poll(() => environments.names()).toEqual(['Local', 'Production', 'Staging']);
    // Sorted, the default is still the space's first.
    await expect(environments.item('Production')).toContainText('(default)');
    await environments.sortBy('Name');
    await expect.poll(() => environments.names()).toEqual(['Staging', 'Production', 'Local']);
    // Cleared: the space's order again.
    await environments.sortBy('Name');
    await expect.poll(() => environments.names()).toEqual(['Production', 'Staging', 'Local']);
  });

  test('reorders environments with Move Up; the first one is the default', async ({ page, api, space }) => {
    await api.addEnvironment(space.id, { name: 'Staging', url: 'https://staging.example.com/' });
    await api.addEnvironment(space.id, { name: 'Production', url: 'https://www.example.com/' });
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    await expect.poll(() => environments.names()).toEqual(['Staging', 'Production']);
    await expect(environments.item('Staging')).toContainText('(default)');

    await environments.move('Production', 'Move Up');

    await expect.poll(() => environments.names()).toEqual(['Production', 'Staging']);
    await expect(environments.item('Production')).toContainText('(default)');
    await expect(environments.item('Staging')).not.toContainText('(default)');
    await expect.poll(async () => (await stored(api, space.id)).map(it => it.name)).toEqual(['Production', 'Staging']);
    await page.reload();
    await expect.poll(() => environments.names()).toEqual(['Production', 'Staging']);
  });
});
