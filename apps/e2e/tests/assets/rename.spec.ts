import { AssetsPage } from '../pages/assets.page';
import { cancel } from '../pages/dialogs';
import { assetNamed, assetsIn, listedName } from '../support/assets';
import { pngFile, textFile } from '../support/files';
import { expect, test } from '../support/fixtures';

// Pre-check → action (UI) → post-check (the list, after a reload, the App API, the CDN download name).
test.describe('Assets → rename', () => {
  test('renames a file: the extension stays, the download uses the new name @smoke', async ({ page, api, space, request }) => {
    const file = await api.uploadAsset(space.id, textFile('draft.txt'));
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('draft.txt')).toBeVisible();
    const form = await assets.openEdit('draft.txt', 'File');
    await expect(form.getByLabel('Name', { exact: true })).toHaveValue('draft');
    await expect(form).toContainText('.txt');
    await cancel(form);

    // Action
    await assets.rename('draft.txt', 'File', 'final-notes');

    // Post-check
    await expect(assets.row('final-notes.txt')).toBeVisible();
    await expect(assets.row('draft.txt')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('final-notes.txt')).toBeVisible();
    expect(await assetNamed(api, space.id, 'final-notes.txt')).toMatchObject({ id: file.id, extension: '.txt' });
    const download = await request.get(`/api/cdn/v1/spaces/${space.id}/assets/${file.id}/download`);
    expect(download.headers()['content-disposition']).toContain('final-notes.txt');
  });

  test("edits an image's alt text", async ({ page, api, space }) => {
    const file = await api.uploadAsset(space.id, pngFile('hero.png'));
    const assets = new AssetsPage(page);

    // Pre-check: no alt text.
    await assets.goto(space.id);
    expect((await assetNamed(api, space.id, 'hero.png'))?.alt).toBeUndefined();

    // Action
    await assets.editFile('hero.png', { alt: 'A mountain at sunrise' });

    // Post-check: stored, shown when editing again, the name unchanged.
    await expect.poll(async () => (await assetNamed(api, space.id, 'hero.png'))?.alt).toBe('A mountain at sunrise');
    expect(await assetNamed(api, space.id, 'hero.png')).toMatchObject({ id: file.id, name: 'hero', extension: '.png' });
    await page.reload();
    await expect(assets.row('hero.png')).toBeVisible();
    const again = await assets.openEdit('hero.png', 'File');
    await expect(again.getByLabel('Alt Text')).toHaveValue('A mountain at sunrise');
    await expect(again.getByLabel('Name', { exact: true })).toHaveValue('hero');
    // The length counter sits inside the field's frame, at its bottom (the input group), as on the Name field.
    const counter = again.getByTestId('alt-length');
    await expect(counter).toHaveText('21/500');
    const frame = await again.getByLabel('Alt Text').locator('xpath=..').boundingBox();
    const box = await counter.boundingBox();
    expect(box && frame && box.y >= frame.y && box.y + box.height <= frame.y + frame.height).toBe(true);
    await cancel(again);
  });

  test('renames a folder; what is inside stays inside', async ({ page, api, space }) => {
    const folder = await api.createAssetFolder(space.id, 'Images');
    await api.uploadAsset(space.id, pngFile('inside.png'), folder.id);
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('Images')).toBeVisible();

    // Action
    await assets.rename('Images', 'Folder', 'Photos');

    // Post-check: the list, after a reload, the API, and what is inside.
    await expect(assets.row('Photos')).toBeVisible();
    await expect(assets.row('Images')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('Photos')).toBeVisible();
    await expect(assets.row('Images')).toHaveCount(0);
    expect(await assetNamed(api, space.id, 'Photos')).toMatchObject({ id: folder.id, kind: 'folder' });
    expect((await assetsIn(api, space.id, folder.id)).map(listedName)).toEqual(['inside.png']);
    await assets.openFolder('Photos');
    await expect(assets.row('inside.png')).toBeVisible();
  });

  test('accepts a name another asset in the folder has; cancelling keeps the name', async ({ page, api, space }) => {
    await api.uploadAsset(space.id, pngFile('logo.png'));
    await api.uploadAsset(space.id, pngFile('photo.jpg'));
    await api.createAssetFolder(space.id, 'Images');
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.rows).toHaveCount(3);

    // Action → post-check: cancel keeps the name.
    const form = await assets.openEdit('logo.png', 'File');
    await form.getByLabel('Name', { exact: true }).fill('not-saved');
    await cancel(form);
    await expect(assets.row('logo.png')).toBeVisible();

    // Action → post-check: a file's name (another extension) and a folder's name are accepted (duplicates are allowed:
    // the folder's list is paged, docs/roadmap/asset-names.md).
    await assets.rename('logo.png', 'File', 'photo');
    await assets.rename('Images', 'Folder', 'photo');
    expect((await assetsIn(api, space.id)).map(listedName).sort()).toEqual(['photo', 'photo.jpg', 'photo.png']);
  });

  test('a file with a short name or spaces around it takes an alt text without a new name', async ({ page, api, space }) => {
    const short = await api.uploadAsset(space.id, pngFile('a.png'));
    const spaced = await api.uploadAsset(space.id, pngFile(' logo .png'));
    const assets = new AssetsPage(page);

    // Pre-check: stored as uploaded.
    await assets.goto(space.id);
    await expect(assets.rows).toHaveCount(2);
    expect((await assetsIn(api, space.id)).map(it => it.name).sort()).toEqual([' logo ', 'a']);

    // Action: only the alt text; the name stays as the dialog shows it.
    await assets.editFile('a.png', { alt: 'One letter' });
    const form = await assets.openEdit('logo .png', 'File');
    await expect(form.getByLabel('Name', { exact: true })).toHaveValue(' logo ');
    await form.getByLabel('Alt Text').fill('The logo');
    await assets.saveEdit(form, 'File');

    // Post-check: the short name is the same, the spaces around the other are gone.
    await expect(assets.row('logo.png')).toBeVisible();
    await page.reload();
    await expect(assets.row('a.png')).toBeVisible();
    await expect(assets.row('logo.png')).toBeVisible();
    expect(await assetNamed(api, space.id, 'a.png')).toMatchObject({ id: short.id, name: 'a', alt: 'One letter' });
    expect(await assetNamed(api, space.id, 'logo.png')).toMatchObject({ id: spaced.id, name: 'logo', alt: 'The logo' });
  });

  test('a folder takes a name of up to 250 characters, and a long one can be edited', async ({ page, api, space }) => {
    const long = 'x'.repeat(150);
    const folder = await api.createAssetFolder(space.id, long);
    const assets = new AssetsPage(page);

    // Pre-check: the long name can be saved as it is; the counter says how long it may be.
    await assets.goto(space.id);
    const form = await assets.openEdit(long, 'Folder');
    const name = form.getByLabel('Name', { exact: true });
    await expect(form).toContainText('150/250');
    await expect(form.getByRole('button', { name: 'Save' })).toBeEnabled();

    // Action: one character more than fits is not taken.
    await name.fill('y'.repeat(251));
    await expect(name).toHaveValue('y'.repeat(250));
    await assets.saveEdit(form, 'Folder');

    // Post-check
    await expect(assets.row('y'.repeat(250))).toBeVisible();
    await page.reload();
    await expect(assets.row('y'.repeat(250))).toBeVisible();
    expect(await assetsIn(api, space.id)).toMatchObject([{ id: folder.id, name: 'y'.repeat(250) }]);
  });
});
