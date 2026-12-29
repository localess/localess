import { randomUUID } from 'node:crypto';

import type { Page } from '@playwright/test';

import { AssetsPage } from '../pages/assets.page';
import { ContentsPage } from '../pages/contents.page';
import { TranslationsPage } from '../pages/translations.page';
import { allAssets } from '../support/assets';
import { contentById, pageSchema } from '../support/contents';
import { pngFile } from '../support/files';
import { expect, test, uniqueId } from '../support/fixtures';

/** What the page sends that changes something, from now on (a viewer's page must send nothing of the kind). */
function writesOf(page: Page): string[] {
  const writes: string[] = [];
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    // `contents/resolve` only reads (a POST for its body).
    if (request.method() !== 'GET' && pathname.startsWith('/api/app/') && !pathname.endsWith('/resolve')) {
      writes.push(`${request.method()} ${pathname}`);
    }
  });
  return writes;
}

// A viewer opens the same screens as an editor, to read them: nothing on them looks as if it could be changed. That the
// server refuses the writes, route by route: api/role-matrix.spec.ts.
test.describe('What a viewer can read', () => {
  test('a document: its fields, its blocks and every locale, without changing anything', async ({ api, space, createUser, signInAs }) => {
    await api.addLocale(space.id, 'de');
    const card = uniqueId('Card');
    await api.createSchema(space.id, {
      name: card,
      type: 'node',
      displayName: 'Card',
      fields: [{ name: 'heading', kind: 'text', displayName: 'Heading' }],
    });
    const schema = await pageSchema(api, space, [
      { name: 'title', kind: 'text', displayName: 'Title', translatable: true },
      { name: 'cta', kind: 'link', displayName: 'Button' },
      { name: 'image', kind: 'asset', displayName: 'Image' },
      { name: 'body', kind: 'schemas', displayName: 'Body', schemas: [card] },
    ]);
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    const stored = {
      title: 'Hello',
      title_i18n_de: 'Hallo',
      body: ['First', 'Second'].map(heading => ({ _id: randomUUID(), _schema: card, heading })),
    };
    await api.saveDocumentData(space.id, doc, stored);
    const before = await contentById(api, space.id, doc.id);
    const page = await signInAs(await createUser({ role: 'viewer' }));
    const contents = new ContentsPage(page);
    const writes = writesOf(page);

    // The fields, to read; no block can be added, copied, moved or removed.
    await contents.gotoDocument(space.id, doc.id);
    await expect(contents.field('Title')).toHaveValue('Hello');
    await expect(contents.field('Title')).toBeDisabled();
    await expect(contents.blockField('Button').getByRole('button', { name: 'Change link type' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add Asset' })).toBeDisabled();
    const body = contents.blockField('Body');
    await expect(contents.blocks(body)).toHaveCount(2);
    await expect(body.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Save|Publish)/ })).toHaveCount(0);

    // Another locale: its values, and nothing to translate with.
    await contents.editorLocale('German');
    await expect(contents.field('Title')).toHaveValue('Hallo');
    await expect(contents.field('Title')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Translate the field' })).toHaveCount(0);

    // A block opens.
    await contents.blocks(body).nth(1).click();
    await expect(contents.openBlock).toHaveText('Card');
    await expect(contents.field('Heading')).toHaveValue('Second');
    await expect(contents.field('Heading')).toBeDisabled();

    // Ctrl/Cmd+S sends nothing, and leaving asks nothing (an unsaved change would).
    await page.keyboard.press('ControlOrMeta+s');
    await page.getByRole('button', { name: 'Back to Contents' }).click();
    await expect(contents.row('Home')).toBeVisible();
    expect(writes).toEqual([]);
    expect(await contentById(api, space.id, doc.id)).toEqual(before);
  });

  test('a translation: its value in any locale', async ({ api, space, createUser, signInAs }) => {
    await api.addLocale(space.id, 'de');
    await api.createTranslation(space.id, { key: 'greeting', locales: { en: 'Hello', de: 'Hallo' } });
    const page = await signInAs(await createUser({ role: 'viewer' }));
    const translations = new TranslationsPage(page);
    const writes = writesOf(page);

    await translations.gotoWithoutPublish(space.id);
    await translations.item('greeting').click();
    await translations.selectSourceLocale('German');
    await expect(page.getByText('Hallo', { exact: true })).toBeVisible();

    // No locale to write to, no value to edit, nothing to translate with.
    await expect(page.getByLabel('Target Locale')).toHaveCount(0);
    await expect(translations.valueEditor).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^(Translate|Save)/ })).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+s');
    await page.reload();
    await expect(translations.item('greeting')).toBeVisible();
    expect(writes).toEqual([]);
  });

  test('the assets: files to download; a dropped file is not taken', async ({ api, space, createUser, signInAs }) => {
    const page = await signInAs(await createUser({ role: 'viewer' }));
    const assets = new AssetsPage(page);
    const writes = writesOf(page);

    // An empty list doesn't ask for an upload.
    await page.goto(`/features/spaces/${space.id}/assets`);
    await expect(page.getByText('No assets here yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload Assets' })).toHaveCount(0);

    await assets.drop(pngFile('dropped.png'));
    // The next change of the space reaches the page: by then a dropped file would have been sent.
    await api.createAssetFolder(space.id, 'Images');
    await api.uploadAsset(space.id, pngFile('hero.png'));
    await expect(assets.row('hero.png')).toBeVisible();
    expect(writes).toEqual([]);
    expect((await allAssets(api, space.id)).map(it => it.name).sort()).toEqual(['Images', 'hero']);

    // A file's menu holds Download and ends there; a folder has none.
    const folder = assets.area.getByRole('row').filter({ has: page.getByText('Images', { exact: true }) });
    await expect(folder).toBeVisible();
    await expect(folder.getByRole('button', { name: 'Actions' })).toHaveCount(0);
    await assets.row('hero.png').getByRole('button', { name: 'Actions' }).click();
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Download']);
    await expect(page.getByRole('menu').getByRole('separator')).toHaveCount(0);
  });
});
