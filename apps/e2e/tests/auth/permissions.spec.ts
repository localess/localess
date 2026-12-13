import { ContentsPage } from '../pages/contents.page';
import { Shell } from '../pages/shell.page';
import { TranslationsPage } from '../pages/translations.page';
import { pageSchema } from '../support/contents';
import { expect, test } from '../support/fixtures';

test.describe('What a restricted user sees', () => {
  test('a translator reads the space, but sees no settings, no writing actions and no admin area', async ({
    space,
    createUser,
    signInAs,
  }) => {
    const user = await createUser({ role: 'TRANSLATOR' });
    const page = await signInAs(user);
    const shell = new Shell(page);

    await page.goto(`/features/spaces/${space.id}/dashboard`);
    await expect(shell.navLink('Translations')).toBeVisible();
    // Every role reads schemas; settings are a developer's.
    await expect(shell.navLink('Schemas')).toBeVisible();
    await expect(shell.navLink('Settings')).toHaveCount(0);
    await expect(shell.navLink('Users')).toHaveCount(0);

    // The route guards send them away from pages they may not open.
    await page.goto(`/features/spaces/${space.id}/settings/general`);
    await expect(page).toHaveURL(/\/features\/welcome/);
    await page.goto('/features/admin/users');
    await expect(page).toHaveURL(/\/features\/welcome/);

    await page.goto(`/features/spaces/${space.id}/translations`);
    await expect(page.getByRole('button', { name: 'Add Translation' })).toHaveCount(0);
  });

  // They look up an API token first, which the App API gives Developers only: anyone else got "Tokens could not be loaded".
  test('the Draft / Published JSON and Links items are for developers; a menu left empty is not shown', async ({
    page,
    api,
    space,
    createUser,
    signInAs,
  }) => {
    const schema = await pageSchema(api, space);
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    const more = (on: typeof page) => on.getByRole('button', { name: 'More', exact: true });
    const json = /^(Draft|Published) .* JSON$/;

    for (const role of ['VIEWER', 'TRANSLATOR', 'EDITOR'] as const) {
      const user = await signInAs(await createUser({ role }));
      const translations = new TranslationsPage(user);
      await translations.gotoWithoutPublish(space.id);
      if (role === 'VIEWER') {
        // Nothing in it for a viewer: no Translate Locale, no import or export.
        await expect(more(user)).toHaveCount(0);
      } else {
        const items = await translations.moreMenuItems();
        expect(items, role).toContain('Translate Locale');
        expect(
          items.filter(it => json.test(it)),
          role,
        ).toEqual([]);
      }

      // Contents: Links was the menu's only item.
      const contents = new ContentsPage(user);
      await user.goto(`/features/spaces/${space.id}/contents`);
      await expect(contents.row('Home')).toBeVisible();
      await expect(more(user), role).toHaveCount(0);

      // The document keeps its menu (Copy Slug), without the JSON items.
      await contents.gotoDocument(space.id, doc.id);
      await more(user).click();
      await expect(user.getByRole('menuitem', { name: 'Copy Slug' })).toBeVisible();
      await expect(user.getByRole('menuitem', { name: json }), role).toHaveCount(0);
      await user.keyboard.press('Escape');
    }

    // A developer (the admin here) has them all.
    const translations = new TranslationsPage(page);
    await translations.goto(space.id);
    const items = await translations.moreMenuItems();
    expect(items.some(it => /^Draft .* JSON$/.test(it))).toBe(true);
    expect(items.some(it => /^Published .* JSON$/.test(it))).toBe(true);
    await new ContentsPage(page).goto(space.id);
    await more(page).click();
    await expect(page.getByRole('menuitem', { name: 'Links' })).toBeVisible();
  });

  test('a user without a role is asked to contact an administrator', async ({ createUser, signInAs }) => {
    const user = await createUser({ role: null });
    const page = await signInAs(user);
    await page.goto('/features/welcome');
    await expect(page.getByText('Please contact your administrator to grant you access to resources.')).toBeVisible();
  });
});
