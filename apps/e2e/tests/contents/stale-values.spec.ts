import { type Page } from '@playwright/test';

import { ContentsPage } from '../pages/contents.page';
import { expectToast } from '../pages/notifications';
import { Cdn, contentById, pageSchema } from '../support/contents';
import { pngFile } from '../support/files';
import { expect, test, uniqueId } from '../support/fixtures';
import { createEnum, saveSchemaAnyway } from '../support/schemas';
import { escapeRegExp } from '../support/text';

/** The toast of a Save that kept values pointing to something deleted. */
const savedWithStale = (count: number) =>
  new RegExp(`Saved in draft\\. ${count} ${count === 1 ? 'value points' : 'values point'} to deleted content`);

/** Save, kept stale values: the warning instead of the success toast. */
async function saveWithStale(page: Page, count: number): Promise<void> {
  await page.getByRole('button', { name: /^Save/ }).click();
  await expectToast(page, savedWithStale(count));
}

// A value that points to something deleted since (a document, a file, a schema, an enum value) stays in the draft,
// flagged in the editor with a Remove button, until someone removes it. Save keeps it and says so; only a required
// field left with nothing else blocks it. The data is stored through the App API (the server does not check it
// against the schema), then its targets are deleted.
test.describe('Contents → form: values that point to something deleted', () => {
  test('a reference, a link and an asset to deleted content are flagged, kept on Save, and removed by Remove', async ({
    page,
    api,
    space,
    request,
  }) => {
    const fields = [
      { name: 'author', kind: 'reference', displayName: 'Author' },
      { name: 'related', kind: 'references', displayName: 'Related' },
      { name: 'next', kind: 'link', displayName: 'Next' },
    ];
    const schema = await pageSchema(api, space, fields);
    const kept = await api.createDocument(space.id, { name: 'Kept', slug: 'kept', schema: schema.name });
    await api.publishContent(space.id, kept.id);
    const gone = await api.createDocument(space.id, { name: 'Gone', slug: 'gone', schema: schema.name });
    const file = await api.uploadAsset(space.id, pngFile('cover.png'));
    const doc = await api.createDocument(space.id, { name: 'Article', slug: 'article', schema: schema.name });
    const data = {
      author: { kind: 'reference', uri: gone.id },
      related: [
        { kind: 'reference', uri: kept.id },
        { kind: 'reference', uri: gone.id },
      ],
      next: { kind: 'link', type: 'content', target: '_self', uri: gone.id },
      cover: { kind: 'asset', uri: file.id },
    };
    // A file in use can't be deleted, nor one that is gone saved: it goes while no field shows it, then the field is back.
    await api.saveDocumentData(space.id, doc, data, [file.id]);
    await api.delete(`/api/app/spaces/${space.id}/assets/${file.id}`);
    await saveSchemaAnyway(api, space.id, schema.id, { fields: [...fields, { name: 'cover', kind: 'asset', displayName: 'Cover' }] });
    await api.delete(`/api/app/spaces/${space.id}/contents/${gone.id}`);
    const contents = new ContentsPage(page);

    // Pre-check: each one is flagged; the reference still there is shown as it is.
    await contents.gotoDocument(space.id, doc.id);
    await expect(page.getByText('The document this field points to was deleted.')).toHaveCount(2);
    await expect(page.getByText('The document this link points to was deleted.')).toBeVisible();
    await expect(page.getByText('The file this field points to was deleted.')).toBeVisible();
    await expect(contents.pickedDocument('Kept')).toBeVisible();

    // Action: Save. Post-check: saved as it was, with the warning instead of the success toast.
    await saveWithStale(page, 4);
    await expect.poll(async () => (await contentById(api, space.id, doc.id)).data).toMatchObject(data);
    // The CDN resolves the reference still there, and leaves out the deleted one.
    await contents.publish();
    const cdn = (await new Cdn(request, api, space.id).get({ id: doc.id }, { resolveReference: 'true' })).body;
    expect(Object.keys(cdn?.references ?? {})).toEqual([kept.id]);

    // Action: Remove each one. Post-check: nothing flagged, saved without them, the success toast again.
    const flagged = page.getByRole('listitem').or(page.getByRole('alert')).filter({ hasText: 'was deleted.' });
    for (let left = 4; left > 0; left--) {
      await expect(flagged).toHaveCount(left);
      await flagged.first().getByRole('button', { name: 'Remove', exact: true }).click();
    }
    await expect(flagged).toHaveCount(0);
    await contents.save();
    const saved = (await contentById(api, space.id, doc.id)).data!;
    expect(saved).not.toHaveProperty('author');
    expect(saved).not.toHaveProperty('next');
    expect(saved).not.toHaveProperty('cover');
    expect(saved['related']).toEqual([{ kind: 'reference', uri: kept.id }]);
  });

  test('a required field that holds only something deleted blocks Save until it is replaced', async ({ page, api, space }) => {
    const schema = await pageSchema(api, space, [{ name: 'author', kind: 'reference', displayName: 'Author', required: true }]);
    const ann = await api.createDocument(space.id, { name: 'Ann', slug: 'ann', schema: schema.name });
    const gone = await api.createDocument(space.id, { name: 'Gone', slug: 'gone', schema: schema.name });
    const doc = await api.createDocument(space.id, { name: 'Article', slug: 'article', schema: schema.name });
    await api.saveDocumentData(space.id, doc, { author: { kind: 'reference', uri: gone.id } });
    await api.delete(`/api/app/spaces/${space.id}/contents/${gone.id}`);
    const contents = new ContentsPage(page);
    const stored = (await contentById(api, space.id, doc.id)).data;

    // Pre-check
    await contents.gotoDocument(space.id, doc.id);
    await expect(page.getByText('The document this field points to was deleted.')).toBeVisible();

    // Action: Save. Post-check: refused as an empty required field, nothing stored.
    await contents.saveExpectInvalid();
    const errors = await contents.errors();
    await expect(errors).toHaveCount(1);
    await expect(errors.first()).toContainText('the Author Field is required.');
    await page.keyboard.press('Escape');
    expect((await contentById(api, space.id, doc.id)).data).toEqual(stored);

    // Action: remove it and pick a document that exists. Post-check: saved.
    await page.getByRole('listitem').filter({ hasText: 'was deleted.' }).getByRole('button', { name: 'Remove', exact: true }).click();
    await contents.pickDocuments('Add Reference', ['Ann']);
    await contents.save();
    expect((await contentById(api, space.id, doc.id)).data).toMatchObject({ author: { kind: 'reference', uri: ann.id } });
  });

  test('option values the enum no longer has are flagged, kept on Save, and removed by Remove', async ({ page, api, space }) => {
    const colors = await createEnum(api, space.id, uniqueId('Colors'), [
      { name: 'Red', value: 'red' },
      { name: 'Green', value: 'green' },
    ]);
    const schema = await pageSchema(api, space, [
      { name: 'color', kind: 'option', displayName: 'Color', source: colors.name },
      { name: 'tags', kind: 'options', displayName: 'Tags', source: colors.name },
    ]);
    const doc = await api.createDocument(space.id, { name: 'Shirt', slug: 'shirt', schema: schema.name });
    await api.saveDocumentData(space.id, doc, { color: 'green', tags: ['red', 'green'] });
    await saveSchemaAnyway(api, space.id, colors.id, { values: [{ name: 'Red', value: 'red' }] });
    const contents = new ContentsPage(page);
    const removed = page.getByText(new RegExp(`^'green' was removed from ${escapeRegExp(colors.name)}: the API leaves it out\\.$`));

    // Pre-check: both fields say so.
    await contents.gotoDocument(space.id, doc.id);
    await expect(removed).toHaveCount(2);

    // Action: Save. Post-check: kept, with the warning.
    await saveWithStale(page, 2);
    await expect
      .poll(async () => (await contentById(api, space.id, doc.id)).data)
      .toMatchObject({ color: 'green', tags: ['red', 'green'] });

    // Action: Remove both. Post-check: the Option has no value, the Options keeps Red.
    for (let left = 2; left > 0; left--) {
      await expect(removed).toHaveCount(left);
      await removed.first().locator('..').getByRole('button', { name: 'Remove', exact: true }).click();
    }
    await expect(removed).toHaveCount(0);
    await contents.save();
    const saved = (await contentById(api, space.id, doc.id)).data!;
    expect(saved).not.toHaveProperty('color');
    expect(saved['tags']).toEqual(['red']);
  });

  test('a block its field no longer lists is flagged; one of a deleted schema opens read-only, to copy and remove', async ({
    page,
    api,
    space,
  }) => {
    const hero = await api.createSchema(space.id, {
      name: uniqueId('hero'),
      type: 'node',
      displayName: 'Hero',
      fields: [{ name: 'title', kind: 'text', displayName: 'Title' }],
    });
    const card = await api.createSchema(space.id, { name: uniqueId('card'), type: 'node', displayName: 'Card', fields: [] });
    const banner = await api.createSchema(space.id, {
      name: uniqueId('banner'),
      type: 'node',
      displayName: 'Banner',
      fields: [{ name: 'title', kind: 'text', displayName: 'Title' }],
    });
    const body = (schemas: string[]) => [{ name: 'body', kind: 'schemas', displayName: 'Body', schemas }];
    const schema = await pageSchema(api, space, body([hero.name, card.name, banner.name]));
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    const blocks = [
      { _id: uniqueId('b-'), _schema: hero.name, title: 'Welcome' },
      { _id: uniqueId('b-'), _schema: card.name },
      { _id: uniqueId('b-'), _schema: banner.name, title: 'Old banner' },
    ];
    // The field lists Hero only; Banner, listed by no field now, is deleted. Its block is stored after that: while a
    // document holds one the schema can't be deleted (schemas/rename-delete), but older data has such blocks.
    await api.send('put', `/api/app/spaces/${space.id}/schemas/${schema.id}`, { fields: body([hero.name]) });
    await api.delete(`/api/app/spaces/${space.id}/schemas/${banner.id}`);
    await api.saveDocumentData(space.id, doc, { body: blocks });
    const contents = new ContentsPage(page);
    const rows = contents.blocks(contents.blockField('Body'));

    // Pre-check: every block keeps its row; Card and Banner are flagged.
    await contents.gotoDocument(space.id, doc.id);
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).not.toContainText('No longer allowed');
    await expect(rows.nth(1)).toContainText('No longer allowed in this field');
    await expect(rows.nth(2)).toContainText(`Block of a deleted schema '${banner.name}'`);

    // Action: Save. Post-check: every block kept, with the warning (Card and Banner).
    await saveWithStale(page, 2);
    await expect.poll(async () => (await contentById(api, space.id, doc.id)).data?.['body']).toEqual(blocks);

    // Action: open the Banner block. Post-check: read, not edited, with Copy.
    await rows.nth(2).getByText(`Block of a deleted schema '${banner.name}'`).click();
    await expect(page.getByText(`This block's schema '${banner.name}' was deleted.`)).toBeVisible();
    await expect(page.getByText('Old banner', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy title', exact: true })).toBeVisible();
    await expect(contents.field('Title')).toHaveCount(0);

    // Action: Remove it. Post-check: back at the document, two blocks left, saved without it.
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(rows).toHaveCount(2);
    await saveWithStale(page, 1);
    await expect.poll(async () => (await contentById(api, space.id, doc.id)).data?.['body']).toEqual(blocks.slice(0, 2));

    // Action: remove the Card block from its row. Post-check: the success toast again.
    await rows.nth(1).getByRole('button', { name: 'Delete', exact: true }).click();
    await contents.save();
    expect((await contentById(api, space.id, doc.id)).data?.['body']).toEqual(blocks.slice(0, 1));
  });
});
