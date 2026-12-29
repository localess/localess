import type { Page } from '@playwright/test';

import { ContentsPage } from '../pages/contents.page';
import { Shell } from '../pages/shell.page';
import { TranslationsPage } from '../pages/translations.page';
import { pageSchema } from '../support/contents';
import { expect, test } from '../support/fixtures';

test.describe('What a restricted user sees', () => {
  test('a viewer reads the space, but sees no settings, no writing actions and no admin area', async ({ space, createUser, signInAs }) => {
    const user = await createUser({ role: 'viewer' });
    const page = await signInAs(user);
    const shell = new Shell(page);

    await page.goto(`/features/spaces/${space.id}/dashboard`);
    await expect(shell.navLink('Translations')).toBeVisible();
    // Schemas are for developers, settings for a space admin.
    await expect(shell.navLink('Schemas')).toHaveCount(0);
    await expect(shell.navLink('Settings')).toHaveCount(0);
    await expect(shell.navLink('Users')).toHaveCount(0);

    // The route guards send them away from pages they may not open.
    for (const path of ['schemas', 'settings/general']) {
      await page.goto(`/features/spaces/${space.id}/${path}`);
      await expect(page).toHaveURL(/\/features\/welcome/);
    }
    await page.goto('/features/admin/users');
    await expect(page).toHaveURL(/\/features\/welcome/);

    await page.goto(`/features/spaces/${space.id}/translations`);
    await expect(page.getByRole('button', { name: 'Add Translation' })).toHaveCount(0);
  });

  test('Schemas are for developers, Settings with its Webhooks for space admins; old webhook addresses still open', async ({
    api,
    space,
    createUser,
    signInAs,
  }) => {
    const webhook = await api.createWebhook(space.id, { name: 'Deploy', url: 'https://hooks.example.com/', events: ['content.published'] });
    const editor = await signInAs(await createUser({ role: 'editor' }));
    const developer = await signInAs(await createUser({ role: 'developer' }));
    const spaceAdmin = await signInAs(await createUser({ role: 'space_admin' }));

    for (const page of [editor, developer, spaceAdmin]) {
      await page.goto(`/features/spaces/${space.id}/dashboard`);
      await expect(new Shell(page).navLink('Translations')).toBeVisible();
    }
    await expect(new Shell(editor).navLink('Schemas')).toHaveCount(0);
    await new Shell(developer).navLink('Schemas').click();
    await expect(developer.getByRole('button', { name: 'Add Schema' })).toBeVisible();
    await expect(new Shell(developer).navLink('Settings')).toHaveCount(0);
    // An old address leads to the new one, and its guard.
    for (const path of ['developers/webhooks', 'settings/webhooks', 'settings/general']) {
      await developer.goto(`/features/spaces/${space.id}/${path}`);
      await expect(developer).toHaveURL(/\/features\/welcome/);
    }

    const shell = new Shell(spaceAdmin);
    await expect(shell.navLink('Users')).toHaveCount(0);
    await shell.navLink('Settings').click();
    await expect(spaceAdmin).toHaveURL(/\/settings\/general/);
    await spaceAdmin.getByRole('tab', { name: 'Webhooks' }).click();
    await expect(spaceAdmin).toHaveURL(/\/settings\/webhooks$/);
    await expect(spaceAdmin.getByRole('button', { name: 'Add Webhook' })).toBeVisible();

    await spaceAdmin.goto(`/features/spaces/${space.id}/developers/webhooks`);
    await expect(spaceAdmin).toHaveURL(/\/settings\/webhooks$/);
    await expect(spaceAdmin.getByText('Deploy')).toBeVisible();
    await spaceAdmin.goto(`/features/spaces/${space.id}/developers/webhooks/${webhook.id}`);
    await expect(spaceAdmin).toHaveURL(new RegExp(`/settings/webhooks/${webhook.id}$`));
    await expect(spaceAdmin.getByRole('heading', { name: 'Logs' })).toBeVisible();
    await expect(spaceAdmin.getByRole('tab', { name: 'Webhooks' })).toHaveAttribute('aria-selected', 'true');
  });

  test('Links and Draft / Published JSON are for editors and up, and open with a temporary token', async ({
    api,
    space,
    createUser,
    signInAs,
  }) => {
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello' } });
    const schema = await pageSchema(api, space);
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    await api.saveDocumentData(space.id, doc, { title: 'Stored title' });
    // Links lists what is published.
    await api.publishContent(space.id, doc.id);
    const more = (on: Page) => on.getByRole('button', { name: 'More', exact: true });
    const json = /^(Draft|Published) .* JSON$/;
    /** What the tab a menu item opens shows. */
    const opened = async (on: Page, item: string) => {
      const popup = on.waitForEvent('popup');
      await on.getByRole('menuitem', { name: item }).click();
      const tab = await popup;
      await tab.waitForLoadState();
      const text = await tab.locator('body').innerText();
      await tab.close();
      return text;
    };

    // A viewer: no menu on the lists (nothing would be in it), and the document's without the JSON items.
    const viewer = await signInAs(await createUser({ role: 'viewer' }));
    await new TranslationsPage(viewer).gotoWithoutPublish(space.id);
    await expect(more(viewer)).toHaveCount(0);
    await viewer.goto(`/features/spaces/${space.id}/contents`);
    await expect(new ContentsPage(viewer).row('Home')).toBeVisible();
    await expect(more(viewer)).toHaveCount(0);
    await new ContentsPage(viewer).gotoDocument(space.id, doc.id);
    await more(viewer).click();
    await expect(viewer.getByRole('menuitem', { name: 'Copy Slug' })).toBeVisible();
    await expect(viewer.getByRole('menuitem', { name: json })).toHaveCount(0);

    // An editor: each opens the CDN API, which answers.
    const editor = await signInAs(await createUser({ role: 'editor' }));
    await new TranslationsPage(editor).goto(space.id);
    await more(editor).click();
    expect(await opened(editor, 'Draft English JSON')).toContain('"greeting"');
    await new ContentsPage(editor).goto(space.id);
    await more(editor).click();
    expect(await opened(editor, 'Links')).toContain(doc.id);
    await new ContentsPage(editor).gotoDocument(space.id, doc.id);
    await more(editor).click();
    expect(await opened(editor, 'Draft English (Default) JSON')).toContain('Stored title');
  });

  test('a user without a role is asked to contact an administrator', async ({ createUser, signInAs }) => {
    const user = await createUser({ role: null });
    const page = await signInAs(user);
    await page.goto('/features/welcome');
    await expect(page.getByText('Please contact your administrator to grant you access to resources.')).toBeVisible();
  });
});
