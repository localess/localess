import { ContentsPage } from '../pages/contents.page';
import { Cdn, contentById, pageSchema } from '../support/contents';
import { pngFile } from '../support/files';
import { expect, test } from '../support/fixtures';

// Images of the asset library, tables and line breaks in the two editors. Post-check: the stored shape, the editor after
// a reload, and what the CDN API delivers.
test.describe('Contents → form: images and tables in the editors', () => {
  test('Rich Text: an image of an asset, a line break and a table', async ({ page, api, space, request }) => {
    const team = await api.uploadAsset(space.id, pngFile('team.png'));
    await api.send('patch', `/api/app/spaces/${space.id}/assets/${team.id}`, { alt: 'Our team' });
    const schema = await pageSchema(api, space, [{ name: 'body', kind: 'richtext', displayName: 'Body' }]);
    const doc = await api.createDocument(space.id, { name: 'About', slug: 'about', schema: schema.name });
    const contents = new ContentsPage(page);

    // Pre-check: no image to describe, and a table only to insert.
    await contents.gotoDocument(space.id, doc.id);
    const editor = contents.richText('Body');
    await expect(page.getByRole('button', { name: 'Alternative Text' })).toBeDisabled();

    // Action: text, an image, a line break, more text; then the image's alternative text.
    await editor.click();
    await page.keyboard.type('Meet ');
    await contents.pickAssets('Image', ['team.png']);
    await contents.expectEditorFocused();
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('and say hi');
    const image = editor.getByRole('img', { name: 'Our team' });
    await expect.poll(() => image.evaluate(it => (it as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await image.click();
    page.once('dialog', prompt => void prompt.accept('Our team in Zurich'));
    await page.getByRole('button', { name: 'Alternative Text' }).click();
    await expect(editor.getByRole('img', { name: 'Our team in Zurich' })).toBeVisible();
    await contents.expectEditorFocused();

    // A table below: the keyboard stays in the editor after each menu choice.
    await page.keyboard.press('ControlOrMeta+End');
    // The editor hears of a caret the browser moved a moment later. TipTap's own class: the image is no longer selected.
    await expect(editor.locator('.ProseMirror-selectednode')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await contents.tableMenu('Insert table');
    await page.keyboard.type('Name');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Price');
    await contents.tableMenu('Align column right');
    await editor.getByRole('columnheader').nth(2).click();
    await contents.tableMenu('Delete column');
    await editor.getByRole('cell').last().click();
    await contents.tableMenu('Delete row');
    await editor.getByRole('cell').first().click();
    await page.keyboard.type('Tea');
    await page.keyboard.press('Tab');
    await page.keyboard.type('3');
    // Out of the table that ends the field.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('See you');
    await contents.save();
    await contents.publish();

    // Post-check: the image is a reference, as an Asset field stores one, so the asset counts as used.
    const cell = (type: string, text: string, align?: string) => ({
      type,
      attrs: align ? { align } : {},
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    const expected = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Meet ' },
            { type: 'image', attrs: { asset: { kind: 'asset', uri: team.id }, alt: 'Our team in Zurich' } },
            { type: 'hardBreak' },
            { type: 'text', text: 'and say hi' },
          ],
        },
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('tableHeader', 'Name'), cell('tableHeader', 'Price', 'right')] },
            { type: 'tableRow', content: [cell('tableCell', 'Tea'), cell('tableCell', '3', 'right')] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'See you' }] },
      ],
    };
    const body = (await contentById(api, space.id, doc.id)).data!.body;
    expect(body).toMatchObject(expected);
    expect(JSON.stringify(body)).not.toContain('/api/');
    const cdn = (await new Cdn(request, api, space.id).get({ id: doc.id }, { resolveAsset: 'true' })).body;
    expect(cdn?.data?.body).toMatchObject(expected);
    expect(Object.keys(cdn?.assets ?? {})).toEqual([team.id]);
    expect(await api.get(`/api/app/spaces/${space.id}/assets/${team.id}/usage`)).toMatchObject({ documents: { count: 1 } });
    await page.reload();
    await expect(editor.getByRole('img', { name: 'Our team in Zurich' })).toBeVisible();
    await expect(editor.getByRole('columnheader')).toHaveText(['Name', 'Price']);
    await expect(editor.getByRole('cell')).toHaveText(['Tea', '3']);
  });

  test('Markdown, visually: an image of an asset by its public address, and a table', async ({ page, api, space, request }) => {
    const team = await api.uploadAsset(space.id, pngFile('team.png'));
    const schema = await pageSchema(api, space, [{ name: 'notes', kind: 'markdown', displayName: 'Notes' }]);
    const doc = await api.createDocument(space.id, { name: 'Notes', slug: 'notes', schema: schema.name });
    const contents = new ContentsPage(page);

    // Pre-check: the source, where the buttons are off.
    await contents.gotoDocument(space.id, doc.id);
    await expect(contents.field('Notes')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Image', exact: true })).toBeDisabled();

    // Action
    await contents.markdownMode('visual');
    const editor = page.locator('[contenteditable="true"]');
    await editor.click();
    await contents.pickAssets('Image', ['team.png']);
    await contents.expectEditorFocused();
    await page.keyboard.press('Enter');
    await contents.tableMenu('Insert table');
    await page.keyboard.type('Name');
    // A markdown table always has its header row.
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Add row above' })).toBeDisabled();
    await expect(page.getByRole('menuitem', { name: 'Header row' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await contents.save();

    // Post-check: the address answers without a session.
    const notes = (await contentById(api, space.id, doc.id)).data!.notes as string;
    const address = notes.match(/^!\[]\((\S+)\)\n+\| Name/)?.[1];
    expect(address).toContain(`/api/cdn/v1/spaces/${space.id}/assets/${team.id}`);
    expect((await request.get(address!, { headers: { cookie: '' } })).status()).toBe(200);
    await contents.markdownMode('source');
    await expect(contents.field('Notes')).toHaveValue(notes);
  });
});
