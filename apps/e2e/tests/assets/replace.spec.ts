import { AssetsPage } from '../pages/assets.page';
import { ContentsPage } from '../pages/contents.page';
import { cancel, rowMenu } from '../pages/dialogs';
import { expectToast } from '../pages/notifications';
import type { AppApi } from '../support/app-api';
import { allAssets, listedName, original } from '../support/assets';
import { Cdn, contentById, pageSchema } from '../support/contents';
import { pdfFile, pngFile } from '../support/files';
import { expect, test } from '../support/fixtures';

// A file in the place of another in every document, draft and published (docs/features/spaces/assets.md).
test.describe('Assets → replace', () => {
  const image = (file: { id: string }) => ({ kind: 'asset', uri: file.id });

  /** `Home`, online with `file` and a title changed since, and `News`, a draft with `file` in its text. */
  async function documentsWith(api: AppApi, space: { id: string; name: string }, file: { id: string }) {
    const schema = await pageSchema(api, space, [
      { name: 'title', kind: 'text', displayName: 'Title' },
      { name: 'cover', kind: 'asset', displayName: 'Cover' },
      { name: 'notes', kind: 'markdown', displayName: 'Notes' },
    ]);
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    await api.saveDocumentData(space.id, home, { title: 'Online', cover: image(file) }, [file.id]);
    await api.publishContent(space.id, home.id);
    await api.saveDocumentData(space.id, home, { title: 'Later', cover: image(file) }, [file.id]);
    const news = await api.createDocument(space.id, { name: 'News', slug: 'news', schema: schema.name });
    await api.saveDocumentData(space.id, news, { notes: `![Hero](/api/cdn/v1/spaces/${space.id}/assets/${file.id})` }, []);
    return { home, news };
  }

  test('a refused delete replaces the file in every document, online at once, and deletes it', async ({ page, api, space, request }) => {
    const hero = await api.uploadAsset(space.id, pngFile('hero.png'));
    const summer = await api.uploadAsset(space.id, pngFile('summer.png'));
    await api.uploadAsset(space.id, pdfFile('terms.pdf'));
    const { home, news } = await documentsWith(api, space, hero);
    const cdn = new Cdn(request, api, space.id);
    const online = async () => (await cdn.get({ id: home.id })).body?.data;
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('hero.png')).toBeVisible();
    expect(await online()).toMatchObject({ title: 'Online', cover: image(hero) });
    const publishedAt = (await contentById(api, space.id, home.id)).publishedAt;

    // Action: Delete, refused; Replace: only images are offered, and not the file itself.
    const info = await assets.deleteRefused('hero.png');
    await info.getByRole('button', { name: 'Replace…' }).click();
    const picker = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Replace hero.png' }) });
    await expect(assets.pickerRow(picker, 'summer.png')).toBeVisible();
    await expect(assets.pickerRow(picker, 'terms.pdf')).toHaveCount(0);
    await expect(assets.pickerRow(picker, 'hero.png').getByRole('checkbox', { name: 'The file to replace' })).toBeDisabled();
    const confirm = await assets.pickReplacement('hero.png', 'summer.png');
    await expect(confirm.getByRole('listitem')).toHaveText([/^\s*Home \(home\)\s*Online\s*$/, /^\s*News \(news\)\s*$/]);
    await expect(confirm).toContainText('One of them is online: visitors see the new file at once, without a publish.');
    await expect(confirm.getByRole('checkbox', { name: 'Delete hero.png afterwards' })).toBeChecked();
    await assets.confirmReplace(confirm, "'hero.png' has been replaced by 'summer.png' and deleted.");

    // Post-check: the file is gone; both documents use the other one; only the file changed online.
    await expect(assets.row('hero.png')).toHaveCount(0);
    await page.reload();
    await expect(assets.row('summer.png')).toBeVisible();
    await expect(assets.row('hero.png')).toHaveCount(0);
    expect(await original(request, space.id, hero.id)).toBe(404);
    expect(await online()).toMatchObject({ title: 'Online', cover: image(summer) });
    const after = await contentById(api, space.id, home.id);
    expect(after.data).toMatchObject({ title: 'Later', cover: image(summer) });
    expect(after.publishedAt).toBe(publishedAt);
    expect((await contentById(api, space.id, news.id)).data).toMatchObject({
      notes: `![Hero](/api/cdn/v1/spaces/${space.id}/assets/${summer.id})`,
    });
    await new ContentsPage(page).gotoDocument(space.id, home.id);
    await expect(new ContentsPage(page).pickedAsset('summer.png')).toBeVisible();
  });

  test('from the row menu the file stays; cancelled, nothing changes; a file no document uses has nothing to replace', async ({
    page,
    api,
    space,
  }) => {
    const hero = await api.uploadAsset(space.id, pngFile('hero.png'));
    const summer = await api.uploadAsset(space.id, pngFile('summer.png'));
    const { home } = await documentsWith(api, space, hero);
    const assets = new AssetsPage(page);
    const cover = async () => (await contentById(api, space.id, home.id)).data?.['cover'];

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('hero.png')).toBeVisible();
    expect(await cover()).toEqual(image(hero));

    // Action: cancelled at the last step.
    await rowMenu(page, assets.row('hero.png'), 'Replace…');
    let confirm = await assets.pickReplacement('hero.png', 'summer.png');
    await expect(confirm.getByRole('checkbox', { name: 'Delete hero.png afterwards' })).not.toBeChecked();
    await cancel(confirm);
    expect(await cover()).toEqual(image(hero));

    // Action: confirmed.
    await rowMenu(page, assets.row('hero.png'), 'Replace…');
    confirm = await assets.pickReplacement('hero.png', 'summer.png');
    await assets.confirmReplace(confirm, "'hero.png' has been replaced by 'summer.png'.");

    // Post-check
    expect(await cover()).toEqual(image(summer));
    await page.reload();
    await expect(assets.row('hero.png')).toBeVisible();

    // Action: again, now that no document uses it.
    await rowMenu(page, assets.row('hero.png'), 'Replace…');
    await expectToast(page, "No document uses 'hero.png'");
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await allAssets(api, space.id)).map(listedName).sort()).toEqual(['hero.png', 'summer.png']);
  });

  test('a folder: its files are replaced one by one, then it can be deleted', async ({ page, api, space }) => {
    const photos = await api.createAssetFolder(space.id, 'Photos');
    const hero = await api.uploadAsset(space.id, pngFile('hero.png'), photos.id);
    const summer = await api.uploadAsset(space.id, pngFile('summer.png'));
    const { home } = await documentsWith(api, space, hero);
    const assets = new AssetsPage(page);

    // Pre-check
    await assets.goto(space.id);
    await expect(assets.row('Photos')).toBeVisible();

    // Action: the picker starts in the file's folder; the other file is at the root.
    const info = await assets.deleteRefused('Photos');
    await expect(info).toContainText('hero.png (~/Photos) · 2 documents');
    await info.getByRole('button', { name: 'Replace hero.png…' }).click();
    const picker = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Replace hero.png' }) });
    await expect(assets.pickerRow(picker, 'hero.png')).toBeVisible();
    await picker.getByRole('button', { name: 'Root folder' }).click();
    const confirm = await assets.pickReplacement('hero.png', 'summer.png');
    await assets.confirmReplace(confirm, "'hero.png' has been replaced by 'summer.png' and deleted.");

    // Post-check: nothing in it is in use any more, so its delete is asked for right away.
    const asked = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Delete Folder' }) });
    await expect(asked).toBeVisible();
    await assets.confirmDelete(asked, 'Photos');
    expect((await allAssets(api, space.id)).map(listedName)).toEqual(['summer.png']);
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ cover: image(summer) });
  });

  test('a document open meanwhile can not bring the deleted file back', async ({ page, api, space }) => {
    const hero = await api.uploadAsset(space.id, pngFile('hero.png'));
    const summer = await api.uploadAsset(space.id, pngFile('summer.png'));
    const { home } = await documentsWith(api, space, hero);
    const contents = new ContentsPage(page);

    // Pre-check: open, with the file.
    await contents.gotoDocument(space.id, home.id);
    await expect(contents.pickedAsset('hero.png')).toBeVisible();

    // Action: replaced and deleted elsewhere, then saved here.
    await api.send('post', `/api/app/spaces/${space.id}/assets/${hero.id}/replace`, { replacementId: summer.id, remove: true });
    await page.getByRole('textbox', { name: 'Title' }).fill('Mine');
    await page.getByRole('button', { name: /^Save/ }).click();

    // Post-check: refused, naming the field; the stored draft stays.
    await expectToast(page, 'Content can not be saved.');
    await expect(page.getByText("'Cover': the file was deleted meanwhile. Remove it or pick another one, then save again")).toBeVisible();
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ title: 'Later', cover: image(summer) });

    // Action: taken out. Post-check: saved.
    const flagged = page.getByRole('listitem').or(page.getByRole('alert')).filter({ hasText: 'was deleted.' });
    await flagged.first().getByRole('button', { name: 'Remove', exact: true }).click();
    await contents.save();
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ title: 'Mine' });
  });
});
