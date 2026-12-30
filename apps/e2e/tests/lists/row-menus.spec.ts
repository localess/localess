import { type Locator, type Page } from '@playwright/test';

import { AdminUsersPage } from '../pages/admin-users.page';
import { AssetsPage } from '../pages/assets.page';
import { ContentsPage } from '../pages/contents.page';
import { openRowMenu } from '../pages/dialogs';
import { EnvironmentsPage } from '../pages/environments.page';
import { LocalesPage } from '../pages/locales.page';
import { SchemasPage } from '../pages/schemas.page';
import { WebhooksPage } from '../pages/webhooks.page';
import { type AppApi } from '../support/app-api';
import { pageSchema } from '../support/contents';
import { pngFile } from '../support/files';
import { expect, test, type TestSpace, uniqueName } from '../support/fixtures';

/** One list: what is in it, and what others change there through the API while a row's menu is open. */
interface List {
  /** The row whose menu is open. */
  row: Locator;
  /** Changes another row; answers what the list shows then. */
  changeOther: () => Promise<Locator>;
  /** Changes the row itself; answers what the list, or the open menu, shows then. */
  changeOwn: () => Promise<Locator>;
  removeOwn: () => Promise<unknown>;
}

interface ListInput {
  page: Page;
  api: AppApi;
  space: TestSpace;
}

const lists: Record<string, (input: ListInput) => Promise<List>> = {
  Contents: async ({ page, api, space }) => {
    const { name: schema } = await pageSchema(api, space);
    const own = await api.createDocument(space.id, { name: 'Own', slug: 'own', schema });
    const other = await api.createDocument(space.id, { name: 'Other', slug: 'other', schema });
    const contents = new ContentsPage(page);
    await contents.goto(space.id);
    return {
      row: contents.row('Own'),
      changeOther: async () => {
        await api.send('patch', `/api/app/spaces/${space.id}/contents/${other.id}`, { name: 'Other renamed' });
        return contents.row('Other renamed');
      },
      // The menu follows the row: only a published document offers Unpublish.
      changeOwn: async () => {
        await api.publishContent(space.id, own.id);
        return page.getByRole('menuitem', { name: 'Unpublish', exact: true });
      },
      removeOwn: () => api.delete(`/api/app/spaces/${space.id}/contents/${own.id}`),
    };
  },
  Assets: async ({ page, api, space }) => {
    const own = await api.uploadAsset(space.id, pngFile('own.png'));
    const other = await api.uploadAsset(space.id, pngFile('other.png'));
    const assets = new AssetsPage(page);
    await assets.goto(space.id);
    const url = `/api/app/spaces/${space.id}/assets`;
    return {
      // By its place: the row's name changes.
      row: assets.rows.nth(1),
      changeOther: async () => {
        await api.send('patch', `${url}/${other.id}`, { name: 'other-renamed' });
        return assets.row('other-renamed.png');
      },
      changeOwn: async () => {
        await api.send('patch', `${url}/${own.id}`, { name: 'own-renamed' });
        return assets.row('own-renamed.png');
      },
      removeOwn: () => api.delete(`${url}/${own.id}`),
    };
  },
  Schemas: async ({ page, api, space }) => {
    const own = await api.createSchema(space.id, { name: 'own', type: 'node' });
    const other = await api.createSchema(space.id, { name: 'other', type: 'node' });
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);
    const url = `/api/app/spaces/${space.id}/schemas`;
    return {
      row: schemas.row('own'),
      changeOther: async () => {
        await api.send('put', `${url}/${other.id}`, { displayName: 'Other renamed', fields: [] });
        return page.getByText('Other renamed');
      },
      changeOwn: async () => {
        await api.send('put', `${url}/${own.id}`, { displayName: 'Own renamed', fields: [] });
        return page.getByText('Own renamed');
      },
      removeOwn: () => api.delete(`${url}/${own.id}`),
    };
  },
  Locales: async ({ page, api, space }) => {
    await api.addLocale(space.id, 'de');
    const locales = new LocalesPage(page);
    await locales.goto(space.id);
    const url = `/api/app/spaces/${space.id}/locales`;
    return {
      row: locales.row('de'),
      changeOther: async () => {
        await api.addLocale(space.id, 'fr');
        return locales.row('fr');
      },
      // The row moves: the first one now, under the header.
      changeOwn: async () => {
        await api.send('post', `${url}/de/move`, { position: 0 });
        return locales.row('de').and(page.getByRole('row').nth(1));
      },
      removeOwn: () => api.delete(`${url}/de`),
    };
  },
  'Visual Editor': async ({ page, api, space }) => {
    const url = 'https://www.example.com/';
    await api.addEnvironment(space.id, { name: 'Other', url });
    await api.addEnvironment(space.id, { name: 'Own', url });
    const [other, own] = await api.findSpaceEnvironments(space.id);
    const environments = new EnvironmentsPage(page);
    await environments.goto(space.id);
    const route = `/api/app/spaces/${space.id}/environments`;
    return {
      row: environments.items().nth(1),
      changeOther: async () => {
        await api.send('put', `${route}/${other.id}`, { name: 'Other renamed', url });
        return environments.item('Other renamed');
      },
      changeOwn: async () => {
        await api.send('put', `${route}/${own.id}`, { name: 'Own renamed', url });
        return environments.item('Own renamed');
      },
      removeOwn: () => api.delete(`${route}/${own.id}`),
    };
  },
  Webhooks: async ({ page, api, space }) => {
    const hook = { url: 'https://hooks.example.com/', events: ['content.published'] };
    const own = await api.createWebhook(space.id, { name: 'Own', ...hook });
    await api.createWebhook(space.id, { name: 'Other', ...hook });
    const webhooks = new WebhooksPage(page);
    await webhooks.goto(space.id);
    return {
      row: webhooks.row('Own'),
      changeOther: async () => {
        await api.createWebhook(space.id, { name: 'Added', ...hook });
        return webhooks.row('Added');
      },
      // The menu follows the row: a disabled webhook offers Enable.
      changeOwn: async () => {
        await api.setWebhookEnabled(space.id, own.id, false);
        return page.getByRole('menuitem', { name: 'Enable', exact: true });
      },
      removeOwn: () => api.delete(`/api/app/spaces/${space.id}/webhooks/${own.id}`),
    };
  },
};

// Lists read themselves again on every change (server-sent events): pre-check (the menu is open) → a change through the
// API, as from a colleague → post-check (the list shows it, the same menu is still open).
async function menuStaysOpen(page: Page, { row, changeOther, changeOwn, removeOwn }: List): Promise<void> {
  const menu = await openRowMenu(page, row);

  await expect(await changeOther()).toBeVisible();
  await expect(menu).toBeVisible();

  await expect(await changeOwn()).toBeVisible();
  await expect(menu).toBeVisible();

  // Deleted by someone else: the menu goes with its row.
  await removeOwn();
  await expect(menu).toHaveCount(0);
}

test.describe('An open row menu stays open while the list changes', () => {
  for (const [name, open] of Object.entries(lists)) {
    test(name, async ({ page, api, space }) => {
      await menuStaysOpen(page, await open({ page, api, space }));
    });
  }

  test('Users', async ({ page, api, createUser }) => {
    const displayName = uniqueName('Menu');
    const own = await createUser({ displayName });
    const other = await createUser({ displayName });
    const users = new AdminUsersPage(page);
    await users.goto(displayName);
    await menuStaysOpen(page, {
      row: users.row(own.email),
      changeOther: async () => {
        await api.updateUser(other.id, { role: 'developer' });
        return users.row(other.email).getByText('Developer');
      },
      changeOwn: async () => {
        await api.send('patch', `/api/app/users/${own.id}/status`, { disabled: true });
        return page.getByRole('menuitem', { name: 'Enable', exact: true });
      },
      removeOwn: () => api.deleteUser(own.id),
    });
  });
});
