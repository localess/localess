import { cancel } from '../pages/dialogs';
import { expectToast } from '../pages/notifications';
import { SchemasPage } from '../pages/schemas.page';
import type { AppApi } from '../support/app-api';
import { Cdn, contentById } from '../support/contents';
import { expect, test, type TestSpace, uniqueId } from '../support/fixtures';
import { createEnum, schemaNamed } from '../support/schemas';

/** A page schema with a title, a teaser and a body of cards and banners; Home holds all of it, About a card only. */
async function pageWithBlocks(api: AppApi, space: TestSpace) {
  const names = { card: uniqueId('Card'), banner: uniqueId('Banner'), page: uniqueId('Page') };
  await api.createSchema(space.id, { name: names.card, type: 'node', displayName: 'Card' });
  await api.createSchema(space.id, { name: names.banner, type: 'node', displayName: 'Banner' });
  const schema = await api.createSchema(space.id, {
    name: names.page,
    type: 'root',
    displayName: 'Page',
    fields: [
      { name: 'title', kind: 'text', displayName: 'Title' },
      { name: 'teaser', kind: 'text', displayName: 'Teaser' },
      { name: 'unused', kind: 'text', displayName: 'Unused' },
      { name: 'body', kind: 'schemas', displayName: 'Body', schemas: [names.card, names.banner] },
    ],
  });
  const card = { _id: uniqueId('c-'), _schema: names.card };
  const banner = { _id: uniqueId('b-'), _schema: names.banner };
  const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
  const about = await api.createDocument(space.id, { name: 'About', slug: 'about', schema: names.page });
  await api.saveDocumentData(space.id, home, { title: 'Home', teaser: 'New', body: [card, banner] });
  await api.saveDocumentData(space.id, about, { title: 'About', body: [card] });
  await api.publishContent(space.id, home.id);
  const fields = async () => (await schemaNamed(api, space.id, names.page))?.fields;
  return { schema, names, home, fields };
}

// Pre-check → action (the fields, then Save) → post-check (the editor, after a reload, the App API, the CDN).
test.describe('Schemas → a change that takes content off the website', () => {
  test('says which documents lose what; Cancel keeps the unsaved change, Save Anyway saves it', async ({ page, api, space, request }) => {
    const { schema, names, home, fields } = await pageWithBlocks(api, space);
    const cdn = new Cdn(request, api, space.id);
    const schemas = new SchemasPage(page);

    // Pre-check: the site serves the teaser and both blocks.
    const before = await fields();
    expect(before?.map(it => it.name)).toEqual(['title', 'teaser', 'unused', 'body']);
    expect((await cdn.get({ id: home.id })).body?.data).toMatchObject({
      teaser: 'New',
      body: [{ _schema: names.card }, { _schema: names.banner }],
    });
    await schemas.gotoEditor(space.id, schema);
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'teaser', 'unused', 'body']);

    // Action: two fields deleted (one no document fills), a schema taken off the list, Save.
    await schemas.deleteField('teaser');
    await schemas.deleteField('unused');
    await schemas.disallowSchema('body', 'Banner');
    let question = await schemas.saveAsking();

    // Post-check: what is lost and where; not the field no document fills.
    await expect(question.getByRole('listitem').filter({ hasText: 'Deleted or renamed field Teaser' })).toContainText(
      /1 document\s+Home \(home\)/,
    );
    await expect(question.getByRole('listitem').filter({ hasText: 'Banner, in the field Body' })).toContainText(
      /1 document\s+Home \(home\)/,
    );
    await expect(question).not.toContainText('Unused');
    await expect(question).not.toContainText('About');

    // Cancel: the change stays in the editor, nothing is stored.
    await cancel(question);
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'body']);
    expect(await fields()).toEqual(before);

    // Save Anyway: stored.
    await expect(schemas.saveButton).toBeEnabled();
    question = await schemas.saveAsking();
    await question.getByRole('button', { name: 'Save Anyway' }).click();
    await expect(question).toBeHidden();
    await expectToast(page, 'Schema has been updated.');
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'body']);
    expect(await fields()).toMatchObject([{ name: 'title' }, { name: 'body', schemas: [names.card] }]);

    // As said: the site loses it at the next publish, the draft keeps it.
    await api.publishContent(space.id, home.id);
    await expect.poll(async () => (await cdn.get({ id: home.id })).body?.data['body']).toMatchObject([{ _schema: names.card }]);
    expect((await cdn.get({ id: home.id })).body?.data).not.toHaveProperty('teaser');
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ teaser: 'New', body: [{}, { _schema: names.banner }] });
  });

  test('asks nothing when no document holds what goes', async ({ page, api, space }) => {
    const { schema, fields } = await pageWithBlocks(api, space);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect(schemas.item('unused')).toBeVisible();

    // Action: `save` waits for the toast, which a question would hold back.
    await schemas.deleteField('unused');
    await schemas.addField('lead');
    await schemas.closeSheet();
    await schemas.save();

    // Post-check
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'teaser', 'body', 'lead']);
    expect((await fields())?.map(it => it.name)).toEqual(['title', 'teaser', 'body', 'lead']);
  });

  test('asks before an enum value goes that a document has chosen, not for one nobody has', async ({ page, api, space, request }) => {
    const names = { colors: uniqueId('Colors'), page: uniqueId('Page') };
    const colors = await createEnum(api, space.id, names.colors, [
      { name: 'Red', value: 'red' },
      { name: 'Green', value: 'green' },
      { name: 'Blue', value: 'blue' },
    ]);
    const fields = [{ name: 'color', kind: 'option', source: names.colors }];
    await api.createSchema(space.id, { name: names.page, type: 'root', displayName: 'Page', fields });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
    await api.saveDocumentData(space.id, home, { color: 'green' });
    await api.publishContent(space.id, home.id);
    const cdn = new Cdn(request, api, space.id);
    const schemas = new SchemasPage(page);
    const values = async () => (await schemaNamed(api, space.id, names.colors))?.values?.map(it => it.value);

    // Pre-check: chosen, and served.
    await schemas.gotoEditor(space.id, colors, 'enum');
    await expect.poll(() => schemas.itemNames()).toEqual(['red', 'green', 'blue']);
    expect((await cdn.get({ id: home.id })).body?.data).toMatchObject({ color: 'green' });

    // Action: nobody chose blue; Home has green.
    await schemas.deleteValue('blue');
    await schemas.save();
    await schemas.deleteValue('green');
    let question = await schemas.saveAsking();
    await expect(question.getByRole('listitem').filter({ hasText: 'Deleted or changed option Green (green)' })).toContainText(
      /1 document\s+Home \(home\)/,
    );
    await expect(question).not.toContainText('Blue');

    // Cancel stores nothing.
    await cancel(question);
    expect(await values()).toEqual(['red', 'green']);

    // Save Anyway does, and the site loses it at the next publish.
    await expect(schemas.saveButton).toBeEnabled();
    question = await schemas.saveAsking();
    await question.getByRole('button', { name: 'Save Anyway' }).click();
    await expectToast(page, 'Schema has been updated.');
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['red']);
    expect(await values()).toEqual(['red']);
    await api.publishContent(space.id, home.id);
    await expect.poll(async () => (await cdn.get({ id: home.id })).body?.data).not.toHaveProperty('color');
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ color: 'green' });
  });

  test('says when a value stays but no longer fits the new kind of its field', async ({ page, api, space, request }) => {
    const { schema, home, fields } = await pageWithBlocks(api, space);
    const cdn = new Cdn(request, api, space.id);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect(schemas.item('teaser')).toBeVisible();

    // Action: a text becomes a number.
    await schemas.editField('teaser', { kind: 'Number' });
    const question = await schemas.saveAsking('Content will not fit its field');
    await expect(question.getByRole('listitem').filter({ hasText: 'Field Teaser, changed to Number' })).toContainText(
      /1 document\s+Home \(home\)/,
    );
    await question.getByRole('button', { name: 'Save Anyway' }).click();

    // Post-check: stored, and the site still gets the text.
    await expectToast(page, 'Schema has been updated.');
    await page.reload();
    await expect(schemas.item('teaser')).toBeVisible();
    expect((await fields())?.find(it => it.name === 'teaser')).toMatchObject({ kind: 'number' });
    await api.publishContent(space.id, home.id);
    expect((await cdn.get({ id: home.id })).body?.data).toMatchObject({ teaser: 'New' });
  });
});
