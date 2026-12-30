import { ContentsPage } from '../pages/contents.page';
import { SchemasPage } from '../pages/schemas.page';
import { Cdn, contentById } from '../support/contents';
import { expect, test, uniqueId } from '../support/fixtures';
import { schemaNamed } from '../support/schemas';

// A field on its way out: marked in the schema, emptied document by document, deleted once nothing is left in it.
test.describe('Schemas → deprecated fields', () => {
  test('a field is deprecated, its content moved, and then deleted without a question', async ({ page, api, space, request }) => {
    const name = uniqueId('Page');
    const schema = await api.createSchema(space.id, {
      name,
      type: 'root',
      displayName: 'Page',
      fields: [
        { name: 'teaser', kind: 'text', displayName: 'Teaser', required: true },
        { name: 'lead', kind: 'text', displayName: 'Lead' },
      ],
    });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: name });
    const about = await api.createDocument(space.id, { name: 'About', slug: 'about', schema: name });
    await api.saveDocumentData(space.id, home, { teaser: 'New' });
    await api.saveDocumentData(space.id, about, { lead: 'About us' });
    await api.publishContent(space.id, home.id);
    const cdn = new Cdn(request, api, space.id);
    const served = async () => (await cdn.get({ id: home.id })).body?.data;
    const teaser = async () => (await schemaNamed(api, space.id, name))?.fields?.find(it => it.name === 'teaser');
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);

    // Pre-check: a field like any other, required, served.
    await schemas.gotoEditor(space.id, schema);
    await expect(schemas.item('teaser')).toContainText('Required');
    await expect(schemas.item('teaser')).not.toContainText('Deprecated');
    expect(await teaser()).not.toHaveProperty('deprecated');
    expect(await served()).toMatchObject({ teaser: 'New' });

    // Action: deprecated, with a message. Nothing leaves the website, so Save asks nothing.
    await schemas.editField('teaser', { deprecated: true, deprecationMessage: 'Use Lead' });
    await schemas.save();

    // Post-check: marked, with the documents still to move, also after a reload; stored; still served.
    await expect(schemas.item('teaser')).toContainText('Deprecated');
    await expect(schemas.item('teaser')).toContainText('1 document left');
    await page.reload();
    await expect(schemas.item('teaser')).toContainText('1 document left');
    expect(await teaser()).toMatchObject({ required: true, deprecated: true, deprecatedDescription: 'Use Lead' });
    await api.publishContent(space.id, home.id);
    await expect.poll(served).toMatchObject({ teaser: 'New' });

    // A document that never filled it hides it, and saves without it though it is required.
    await contents.gotoDocument(space.id, about.id);
    await expect(page.getByText('1 deprecated field without a value is hidden.')).toBeVisible();
    await expect(contents.field('Teaser')).toHaveCount(0);
    await contents.field('Lead').fill('About Localess');
    await contents.save();
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(contents.field('Teaser')).toBeVisible();

    // The one that fills it says what to use instead: the content is moved.
    await contents.gotoDocument(space.id, home.id);
    await expect(contents.field('Teaser')).toHaveAccessibleName('Teaser Deprecated');
    await expect(contents.field('Teaser')).toHaveAccessibleDescription('Use Lead');
    await expect(page.getByText('Use Lead', { exact: true })).toBeVisible();
    await contents.field('Lead').fill('New');
    await contents.field('Teaser').fill('');
    await contents.save();
    await page.reload();
    await expect(contents.field('Lead')).toHaveValue('New');
    await expect(contents.field('Teaser')).toHaveCount(0);

    // Nothing is left in it: it goes without a question (`save` waits for the toast, which one would hold back).
    await schemas.gotoEditor(space.id, schema);
    await expect(schemas.item('teaser')).toContainText('Not used any more, can be deleted');
    await schemas.deleteField('teaser');
    await schemas.save();
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['lead']);
    expect(await teaser()).toBeUndefined();
  });

  test('a deprecated switch can be emptied, and a deprecated list takes no new blocks', async ({ page, api, space }) => {
    const names = { page: uniqueId('Page'), card: uniqueId('Card') };
    await api.createSchema(space.id, { name: names.card, type: 'node', displayName: 'Card' });
    await api.createSchema(space.id, {
      name: names.page,
      type: 'root',
      displayName: 'Page',
      fields: [
        { name: 'wide', kind: 'boolean', displayName: 'Wide', deprecated: true },
        { name: 'cards', kind: 'schemas', displayName: 'Cards', schemas: [names.card], deprecated: true },
        { name: 'body', kind: 'schemas', displayName: 'Body', schemas: [names.card] },
      ],
    });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
    const card = (id: string) => ({ _id: id, _schema: names.card });
    await api.saveDocumentData(space.id, home, { wide: false, cards: [card('c1'), card('c2')], body: [card('c3')] });
    const stored = async () => (await contentById(api, space.id, home.id)).data;
    const contents = new ContentsPage(page);

    // Pre-check: `off` is a value too; only the other list offers new blocks.
    await contents.gotoDocument(space.id, home.id);
    await expect(contents.field('Wide')).toBeVisible();
    expect(await stored()).toMatchObject({ wide: false, cards: [{ _id: 'c1' }, { _id: 'c2' }] });
    await expect(contents.blockField('Body').getByRole('button', { name: /^Add Schema|^Clone/ })).toHaveCount(4);
    await expect(contents.blockField('Cards').getByRole('button', { name: /^Add Schema|^Clone/ })).toHaveCount(0);

    // Action: the switch emptied, the blocks deleted, saved.
    await page.getByRole('button', { name: 'Remove Value' }).click();
    for (const left of [1, 0]) {
      await contents.blocks(contents.blockField('Cards')).first().getByRole('button', { name: 'Delete' }).click();
      await expect(contents.blocks(contents.blockField('Cards'))).toHaveCount(left);
    }
    await contents.save();

    // Post-check: neither key is left, and both fields are hidden.
    await page.reload();
    await expect(page.getByText('2 deprecated fields without a value are hidden.')).toBeVisible();
    const after = await stored();
    expect(after).not.toHaveProperty('wide');
    expect(after).not.toHaveProperty('cards');
    expect(after).toMatchObject({ body: [{ _id: 'c3' }] });
  });
});
