import { AssetsPage } from '../pages/assets.page';
import { cancel } from '../pages/dialogs';
import type { AppApi } from '../support/app-api';
import { allAssets, assetNamed, listedName, original } from '../support/assets';
import { PNG_1X1, pngFile, textFile } from '../support/files';
import { expect, test, uniqueId } from '../support/fixtures';

// Pre-check → action (UI) → post-check (the list, after a reload, the App API, the CDN API).
test.describe('Assets → delete', () => {
  test('deletes a file: gone from the list, the API and the CDN @smoke', async ({ page, api, space, request }) => {
    const file = await api.uploadAsset(space.id, pngFile('old.png'));
    await api.uploadAsset(space.id, textFile('keep.txt'));
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('old.png')).toBeVisible();
    expect(await original(request, space.id, file.id)).toEqual(PNG_1X1);

    // Action
    await assets.delete('old.png', 'Asset', 'old');

    // Post-check: gone; the other file stays.
    await expect(assets.row('old.png')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('keep.txt')).toBeVisible();
    await expect(assets.row('old.png')).toHaveCount(0);
    expect((await allAssets(api, space.id)).map(listedName)).toEqual(['keep.txt']);
    expect(await original(request, space.id, file.id)).toBe(404);
  });

  test('deletes a folder with everything in it', async ({ page, api, space, request }) => {
    const folder = await api.createAssetFolder(space.id, 'Archive');
    const sub = await api.createAssetFolder(space.id, 'Old', folder.id);
    const inFolder = await api.uploadAsset(space.id, pngFile('a.png'), folder.id);
    const inSub = await api.uploadAsset(space.id, pngFile('b.png'), sub.id);
    const outside = await api.uploadAsset(space.id, pngFile('outside.png'));
    const assets = new AssetsPage(page);

    // Pre-check: five assets.
    await assets.goto(space.id);
    await expect(assets.row('Archive')).toBeVisible();
    expect(await allAssets(api, space.id)).toHaveLength(5);

    // Action
    await assets.delete('Archive', 'Folder', 'Archive');

    // Post-check: the folder, its subfolder and both files are gone; the file outside stays.
    await expect(assets.row('Archive')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('outside.png')).toBeVisible();
    await expect(assets.row('Archive')).toHaveCount(0);
    expect((await allAssets(api, space.id)).map(it => it.id)).toEqual([outside.id]);
    expect(await original(request, space.id, inFolder.id)).toBe(404);
    expect(await original(request, space.id, inSub.id)).toBe(404);
    expect(await original(request, space.id, outside.id)).toEqual(PNG_1X1);
  });

  test('deleting a folder three levels deep removes every file under it, originals and thumbnails', async ({
    page,
    api,
    space,
    request,
  }) => {
    // Photos/2026/June with a file at every level; Logos beside it must stay.
    const photos = await api.createAssetFolder(space.id, 'Photos');
    const year = await api.createAssetFolder(space.id, '2026', photos.id);
    const june = await api.createAssetFolder(space.id, 'June', year.id);
    const files = [
      await api.uploadAsset(space.id, pngFile('a.png'), photos.id),
      await api.uploadAsset(space.id, pngFile('b.png'), year.id),
      await api.uploadAsset(space.id, pngFile('c.png'), june.id),
    ];
    const logos = await api.createAssetFolder(space.id, 'Logos');
    const logo = await api.uploadAsset(space.id, pngFile('logo.png'), logos.id);
    const thumbnail = async (id: string) => (await request.get(`/api/cdn/v1/spaces/${space.id}/assets/${id}?w=40&thumbnail`)).status();
    const assets = new AssetsPage(page);

    // Pre-check: every file served, original and thumbnail (the thumbnail is stored as a rendition).
    await assets.goto(space.id);
    await expect(assets.row('Photos')).toBeVisible();
    for (const it of [...files, logo]) {
      expect(await original(request, space.id, it.id)).toEqual(PNG_1X1);
      expect(await thumbnail(it.id)).toBe(200);
    }

    // Action
    await assets.delete('Photos', 'Folder', 'Photos');

    // Post-check: the list, after a reload, the API, and nothing served under the deleted folder.
    await expect(assets.row('Photos')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('Logos')).toBeVisible();
    await expect(assets.row('Photos')).toHaveCount(0);
    expect((await allAssets(api, space.id)).map(it => it.id).sort()).toEqual([logos.id, logo.id].sort());
    for (const it of files) {
      expect(await original(request, space.id, it.id)).toBe(404);
      expect(await thumbnail(it.id)).toBe(404);
    }
    expect(await original(request, space.id, logo.id)).toEqual(PNG_1X1);
    expect(await thumbnail(logo.id)).toBe(200);
  });

  /** A published document `Home` with `file` in its Image field. */
  async function homeWith(api: AppApi, space: { id: string }, file: { id: string }) {
    const schema = await api.createSchema(space.id, {
      name: uniqueId('page'),
      type: 'root',
      fields: [{ name: 'image', kind: 'asset' }],
    });
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    await api.saveDocumentData(space.id, doc, { image: { kind: 'asset', uri: file.id } }, [file.id]);
    await api.publishContent(space.id, doc.id);
    return doc;
  }

  test('a file in use is not deleted: in the draft, then only in the published version', async ({ page, api, space, request }) => {
    const file = await api.uploadAsset(space.id, pngFile('used.png'));
    const doc = await homeWith(api, space, file);
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    const before = await assetNamed(api, space.id, 'used.png');
    expect(await api.get(`/api/app/spaces/${space.id}/assets/${file.id}/usage`)).toMatchObject({
      documents: { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] },
    });

    // Action: refused, naming the document.
    let info = await assets.deleteRefused('used.png');
    await expect(info).toContainText('Home (home)');
    await expect(info).not.toContainText('Only the published version uses it');
    await info.getByRole('button', { name: 'Close' }).first().click();
    await expect(info).toBeHidden();

    // Post-check: nothing changed.
    await page.reload();
    await expect(assets.row('used.png')).toBeVisible();
    expect(await assetNamed(api, space.id, 'used.png')).toEqual(before);
    expect(await original(request, space.id, file.id)).toEqual(PNG_1X1);

    // Action: taken out of the draft, the published page still shows it.
    await api.saveDocumentData(space.id, doc, {}, []);
    info = await assets.deleteRefused('used.png');
    await expect(info).toContainText('Only the published version uses it: publish the document again, or unpublish it.');
    await info.getByRole('button', { name: 'Close' }).first().click();
    await expect(info).toBeHidden();
    expect(await original(request, space.id, file.id)).toEqual(PNG_1X1);

    // Action: published without it, it goes.
    await api.publishContent(space.id, doc.id);
    await assets.delete('used.png', 'Asset', 'used');

    // Post-check
    await expect(assets.row('used.png')).toHaveCount(0);
    await page.reload();
    await expect(assets.emptyFolder).toBeVisible();
    expect(await assetNamed(api, space.id, 'used.png')).toBeUndefined();
    expect(await original(request, space.id, file.id)).toBe(404);
  });

  test('a folder with a file in use is not deleted until the file is moved out', async ({ page, api, space, request }) => {
    const photos = await api.createAssetFolder(space.id, 'Photos');
    const year = await api.createAssetFolder(space.id, '2026', photos.id);
    const used = await api.uploadAsset(space.id, pngFile('used.png'), year.id);
    const unused = await api.uploadAsset(space.id, pngFile('unused.png'), photos.id);
    await homeWith(api, space, used);
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('Photos')).toBeVisible();
    const before = await allAssets(api, space.id);
    expect(before).toHaveLength(4);

    // Action: refused, naming the file, where it is, and the document.
    const info = await assets.deleteRefused('Photos');
    await expect(info).toContainText('used.png (~/Photos/2026)');
    await expect(info).toContainText('Home (home)');
    await expect(info).not.toContainText('unused.png');
    await info.getByRole('button', { name: 'Close' }).first().click();
    await expect(info).toBeHidden();

    // Post-check: nothing changed.
    await page.reload();
    await expect(assets.row('Photos')).toBeVisible();
    expect(await allAssets(api, space.id)).toEqual(before);

    // Action: with the file moved to the root, the folder goes.
    await api.send('patch', `/api/app/spaces/${space.id}/assets/${used.id}`, { parentId: null });
    await expect(assets.row('used.png')).toBeVisible();
    await assets.delete('Photos', 'Folder', 'Photos');

    // Post-check: only the file in use is left, and still served.
    await expect(assets.row('Photos')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('used.png')).toBeVisible();
    expect((await allAssets(api, space.id)).map(it => it.id)).toEqual([used.id]);
    expect(await original(request, space.id, used.id)).toEqual(PNG_1X1);
    expect(await original(request, space.id, unused.id)).toBe(404);
  });

  test('cancelling the confirmation keeps the file', async ({ page, api, space, request }) => {
    const file = await api.uploadAsset(space.id, pngFile('keep.png'));
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('keep.png')).toBeVisible();
    const before = await assetNamed(api, space.id, 'keep.png');
    expect(before).toMatchObject({ id: file.id });

    // Action
    await cancel(await assets.openDelete('keep.png', 'Asset'));

    // Post-check: still listed (also after a reload), the same asset in the same folder, the same bytes.
    await expect(assets.row('keep.png')).toBeVisible();
    await page.reload();
    await expect(assets.row('keep.png')).toBeVisible();
    expect(await assetNamed(api, space.id, 'keep.png')).toEqual(before);
    expect(await original(request, space.id, file.id)).toEqual(PNG_1X1);
  });
});
