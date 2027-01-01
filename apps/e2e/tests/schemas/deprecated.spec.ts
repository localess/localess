import { ContentsPage } from '../pages/contents.page';
import { closeDialog, closeMenu, expectRowMenu } from '../pages/dialogs';
import { SchemasPage } from '../pages/schemas.page';
import { CSRF } from '../support/app-api';
import { Cdn, contentById } from '../support/contents';
import { expect, test, uniqueId } from '../support/fixtures';
import { createEnum, schemaNamed } from '../support/schemas';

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

    // Action: deprecated, which turns Required off; taken back before Save, it is required as before.
    const required = schemas.sheet.getByRole('switch', { name: 'Required' });
    await schemas.item('teaser').click();
    await expect(required).toBeChecked();
    await schemas.sheet.getByRole('switch', { name: 'Deprecated' }).click();
    await expect(required).not.toBeChecked();
    await expect(required).toBeDisabled();
    await expect(schemas.sheet.getByText("A deprecated field can't be required.")).toBeVisible();
    await schemas.sheet.getByRole('switch', { name: 'Deprecated' }).click();
    await expect(required).toBeChecked();
    await expect(required).toBeEnabled();
    await schemas.closeSheet();
    await expect(schemas.item('teaser')).toContainText('Required');

    // Action: deprecated, with a message. Nothing leaves the website, so Save asks nothing.
    await schemas.editField('teaser', { deprecated: true, deprecationMessage: 'Use Lead' });
    await schemas.save();

    // Post-check: marked, with the documents still to move, also after a reload; stored; still served.
    await expect(schemas.item('teaser')).toContainText('Deprecated');
    await expect(schemas.item('teaser')).toContainText('1 document left');
    await page.reload();
    await expect(schemas.item('teaser')).toContainText('1 document left');
    await expect(schemas.item('teaser')).not.toContainText('Required');
    expect(await teaser()).toEqual({
      name: 'teaser',
      kind: 'text',
      displayName: 'Teaser',
      deprecated: true,
      deprecatedDescription: 'Use Lead',
    });
    await api.publishContent(space.id, home.id);
    await expect.poll(served).toMatchObject({ teaser: 'New' });

    // A document that never filled it hides it, and saves without it.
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

// Schemas, enums and enum values on their way out: what is there keeps working, nothing new is made of them.
test.describe('Schemas → deprecated schemas and enum values', () => {
  test('an enum value is deprecated, the documents move on, and it is deleted without a question', async ({
    page,
    api,
    space,
    request,
  }) => {
    const names = { page: uniqueId('Page'), colors: uniqueId('Colors') };
    const colors = await createEnum(api, space.id, names.colors, [
      { name: 'Red', value: 'red' },
      { name: 'Blue', value: 'blue' },
      { name: 'Navy', value: 'navy' },
    ]);
    await api.createSchema(space.id, {
      name: names.page,
      type: 'root',
      fields: [{ name: 'color', kind: 'option', displayName: 'Color', source: names.colors }],
    });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
    const about = await api.createDocument(space.id, { name: 'About', slug: 'about', schema: names.page });
    await api.saveDocumentData(space.id, home, { color: 'blue' });
    await api.saveDocumentData(space.id, about, { color: 'red' });
    const cdn = new Cdn(request, api, space.id);
    const values = async () => (await schemaNamed(api, space.id, names.colors))?.values;
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);
    const option = (name: string) => page.getByRole('option', { name });

    // Pre-check: offered to every document.
    await contents.gotoDocument(space.id, about.id);
    await contents.field('Color').click();
    await expect(page.getByRole('option')).toHaveText(['Red', 'Blue', 'Navy']);
    expect((await values())?.[1]).toEqual({ name: 'Blue', value: 'blue' });

    // Action: deprecated, with a message; Save asks nothing.
    await schemas.gotoEditor(space.id, colors, 'enum');
    await schemas.editValue('blue', { deprecated: true, deprecationMessage: 'Use Navy' });
    await schemas.save();

    // Post-check: marked with what is left, also after a reload; stored; still served.
    await expect(schemas.item('blue')).toContainText('1 document left');
    await page.reload();
    await expect(schemas.item('blue')).toContainText('Deprecated');
    await expect(schemas.item('blue')).toContainText('1 document left');
    await expect(schemas.item('red')).not.toContainText('Deprecated');
    expect((await values())?.[1]).toEqual({ name: 'Blue', value: 'blue', deprecated: true, deprecatedDescription: 'Use Navy' });
    await api.publishContent(space.id, home.id);
    await expect.poll(async () => (await cdn.get({ id: home.id })).body?.data).toMatchObject({ color: 'blue' });

    // A document without it can not choose it; the one that has it says what to use instead, and moves on.
    await contents.gotoDocument(space.id, about.id);
    await contents.field('Color').click();
    // Listed last, with what to use instead, and not to be chosen.
    await expect(page.getByRole('option')).toHaveText(['Red', 'Navy', /^Blue\s+Deprecated\s+Use Navy$/]);
    await expect(option('Blue')).toBeDisabled();
    await expect(option('Blue')).toBeVisible();
    await contents.gotoDocument(space.id, home.id);
    await expect(page.getByText('Blue is deprecated: Use Navy')).toBeVisible();
    await contents.field('Color').click();
    await expect(option('Blue')).toHaveAccessibleName('Blue Deprecated Use Navy');
    await expect(option('Blue')).toBeEnabled();
    await page.getByRole('option', { name: 'Navy', exact: true }).click();
    await expect(page.getByText('Blue is deprecated: Use Navy')).toHaveCount(0);
    await contents.save();
    await page.reload();
    await expect(contents.field('Color')).toHaveText('Navy');
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ color: 'navy' });

    // Nobody has it any more: it goes without a question.
    await schemas.gotoEditor(space.id, colors, 'enum');
    await expect(schemas.item('blue')).toContainText('Not used any more, can be deleted');
    await schemas.deleteValue('blue');
    await schemas.save();
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['red', 'navy']);
    expect((await values())?.map(it => it.value)).toEqual(['red', 'navy']);
  });

  test('a deprecated root schema takes no new documents, and keeps those there are', async ({ page, api, space }) => {
    const names = { page: uniqueId('Page'), article: uniqueId('Article') };
    const fields = [{ name: 'title', kind: 'text', displayName: 'Title' }];
    await api.createSchema(space.id, { name: names.page, type: 'root', displayName: 'Old Page', fields });
    await api.createSchema(space.id, { name: names.article, type: 'root', displayName: 'Article', fields });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
    await api.createDocument(space.id, { name: 'News', slug: 'news', schema: names.article });
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);

    // Pre-check: a schema like any other.
    await schemas.goto(space.id);
    await expect(schemas.row(names.page)).not.toContainText('Deprecated');
    expect(await schemaNamed(api, space.id, names.page)).not.toHaveProperty('deprecated');

    // Action
    await schemas.open(names.page);
    await schemas.deprecate('Use Article', 'Fields');
    await schemas.save();

    // Post-check: the list says what is left; stored.
    await schemas.goto(space.id);
    await expect(schemas.row(names.page)).toContainText('Deprecated');
    await expect(schemas.row(names.page)).toContainText('1 document left');
    await expect(schemas.row(names.article)).not.toContainText('Deprecated');
    expect(await schemaNamed(api, space.id, names.page)).toMatchObject({ deprecated: true, deprecatedDescription: 'Use Article' });

    // No new document of it: listed last and not to be chosen, not cloned, and refused by the server too.
    await contents.goto(space.id);
    const form = await contents.openAdd('Document', { name: 'Next' });
    await form.getByLabel('Schema', { exact: true }).click();
    await expect(page.getByRole('option')).toHaveText([/Article/, /^\s*Old Page\s+Deprecated\s+Use Article\s*$/]);
    await expect(page.getByRole('option', { name: 'Old Page' })).toBeDisabled();
    await page.getByRole('option', { name: 'Article', exact: true }).click();
    await form.getByRole('button', { name: 'Cancel' }).click();
    const cloneItem = (count: number) => async (menu: ReturnType<typeof page.getByRole>) => {
      await expect(menu.getByRole('menuitem', { name: 'Edit', exact: true })).toBeVisible({ timeout: 1_000 });
      await expect(menu.getByRole('menuitem', { name: 'Clone', exact: true })).toHaveCount(count, { timeout: 1_000 });
    };
    await expectRowMenu(page, contents.row('Home'), cloneItem(0));
    await closeMenu(page);
    await expectRowMenu(page, contents.row('News'), cloneItem(1));
    await closeMenu(page);
    const clone = await page.request.post(`/api/app/spaces/${space.id}/contents/${home.id}/clone`, { headers: CSRF });
    expect(clone.status()).toBe(409);
    expect(((await clone.json()) as { message: string }).message).toBe(`Schema '${names.page}' is deprecated: no new documents of it`);

    // The one there is says so, and is edited and published as before.
    await contents.gotoDocument(space.id, home.id);
    await expect(page.getByRole('note')).toHaveText(/Old Page is deprecated\.\s*Use Article/);
    await contents.field('Title').fill('Still here');
    await contents.save();
    await contents.goto(space.id);
    await contents.publishRow('Home', 'Document');
    expect((await contentById(api, space.id, home.id)).data).toMatchObject({ title: 'Still here' });

    // Without its last document, it can be deleted.
    await contents.delete('Home', 'Document');
    await schemas.goto(space.id);
    await expect(schemas.row(names.page)).toContainText('Not used any more, can be deleted');
    await schemas.delete(names.page);
    await expect(schemas.row(names.page)).toHaveCount(0);
    expect(await schemaNamed(api, space.id, names.page)).toBeUndefined();
  });

  test('a deprecated node can not be chosen for a new block; its blocks can be edited and deleted, not copied', async ({
    page,
    api,
    space,
  }) => {
    const names = { page: uniqueId('Page'), banner: uniqueId('Banner'), card: uniqueId('Card') };
    const title = { name: 'title', kind: 'text', displayName: 'Title' };
    const banner = await api.createSchema(space.id, { name: names.banner, type: 'node', displayName: 'Banner', fields: [title] });
    await api.createSchema(space.id, { name: names.card, type: 'node', displayName: 'Card', fields: [title] });
    await api.createSchema(space.id, {
      name: names.page,
      type: 'root',
      fields: [{ name: 'body', kind: 'schemas', displayName: 'Body', schemas: [names.banner, names.card] }],
    });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
    await api.saveDocumentData(space.id, home, {
      body: [
        { _id: 'b1', _schema: names.banner, title: 'Sale' },
        { _id: 'c1', _schema: names.card },
      ],
    });
    const stored = async () => (await contentById(api, space.id, home.id)).data;
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);
    const body = contents.blockField('Body');
    const block = (name: string) => contents.blocks(body).filter({ hasText: `#${name}` });

    // Pre-check: a block of it is copied like any other.
    await contents.gotoDocument(space.id, home.id);
    await expect(block(names.banner).getByRole('button', { name: 'Clone the schema' })).toBeVisible();
    await expect(block(names.banner)).not.toContainText('Deprecated');

    // Action
    await schemas.gotoEditor(space.id, banner);
    await schemas.deprecate('Use Card', 'Fields');
    await schemas.save();

    // Post-check: what still blocks deleting it.
    await schemas.goto(space.id);
    await expect(schemas.row(names.banner)).toContainText('1 document left');
    await expect(schemas.row(names.banner)).toContainText('Allowed in 1 field');
    expect(await schemaNamed(api, space.id, names.banner)).toMatchObject({ deprecated: true, deprecatedDescription: 'Use Card' });

    // Its block says what to use instead, and has no Clone; a new block can only be a Card.
    await contents.gotoDocument(space.id, home.id);
    await expect(block(names.banner)).toContainText('Deprecated');
    await expect(block(names.banner)).toContainText('Use Card');
    await expect(block(names.banner).getByRole('button', { name: 'Clone the schema' })).toHaveCount(0);
    await expect(block(names.card).getByRole('button', { name: 'Clone the schema' })).toBeVisible();
    await body
      .getByRole('button', { name: /^Add Schema/ })
      .first()
      .click();
    await expect(page.getByRole('menuitem')).toHaveText([/Card/, /^\s*Banner\s+Deprecated\s+Use Card\s*$/]);
    await expect(page.getByRole('menuitem', { name: 'Banner' })).toBeDisabled();
    await closeMenu(page);

    // It can still be edited, and deleted.
    await block(names.banner).click();
    await expect(page.getByRole('note')).toHaveText(/Banner is deprecated\.\s*Use Card/);
    await contents.field('Title').fill('Last sale');
    await contents.save();
    expect(await stored()).toMatchObject({ body: [{ _id: 'b1', title: 'Last sale' }, { _id: 'c1' }] });
    await contents.backToDocumentRoot();
    await block(names.banner).getByRole('button', { name: 'Delete' }).click();
    await contents.save();
    await page.reload();
    await expect(contents.blocks(body)).toHaveCount(1);
    expect(await stored()).toMatchObject({ body: [{ _id: 'c1' }] });
    await schemas.goto(space.id);
    await expect(schemas.row(names.banner)).toContainText('No documents left');
    // The field still allows it: not deleted yet.
    const info = await schemas.deleteRefused(names.banner, 'Banner');
    await expect(info.getByRole('listitem').filter({ hasText: 'Fields' })).toContainText(`${names.page} › body`);
    await closeDialog(info);
  });

  test('a deprecated enum can not be chosen for another field; the field that uses it keeps it', async ({ page, api, space }) => {
    const names = { page: uniqueId('Page'), old: uniqueId('Old'), brand: uniqueId('Brand') };
    const old = await createEnum(api, space.id, names.old, [{ name: 'Red', value: 'red' }]);
    await createEnum(api, space.id, names.brand, [{ name: 'Red', value: 'red' }]);
    const schema = await api.createSchema(space.id, {
      name: names.page,
      type: 'root',
      fields: [
        { name: 'color', kind: 'option', displayName: 'Color', source: names.old },
        { name: 'accent', kind: 'option', displayName: 'Accent', source: names.brand },
      ],
    });
    const schemas = new SchemasPage(page);
    const source = schemas.sheet.getByLabel('Source', { exact: true });

    // Pre-check: both are offered to either field.
    await schemas.gotoEditor(space.id, schema);
    await schemas.item('accent').click();
    await source.click();
    await expect(page.getByRole('option')).toHaveCount(2);

    // Action
    await schemas.gotoEditor(space.id, old, 'enum');
    await schemas.deprecate('Use Brand', 'Values');
    await schemas.save();

    // Post-check: the list counts the field; stored.
    await schemas.goto(space.id);
    await expect(schemas.row(names.old)).toContainText('Used by 1 field');
    expect(await schemaNamed(api, space.id, names.old)).toMatchObject({ deprecated: true, deprecatedDescription: 'Use Brand' });

    // The other field can take only the new one; the one that uses it says what to use instead, and moves on.
    await schemas.gotoEditor(space.id, schema);
    await schemas.item('accent').click();
    await source.click();
    await expect(page.getByRole('option')).toHaveText([
      new RegExp(names.brand),
      new RegExp(`^\\s*${names.old}\\s+Deprecated\\s+Use Brand\\s*$`),
    ]);
    await expect(page.getByRole('option', { name: names.old })).toBeDisabled();
    await page.getByRole('option', { name: names.brand }).click();
    await schemas.closeSheet();
    await schemas.item('color').click();
    await expect(schemas.sheet.getByText(`${names.old} is deprecated: Use Brand`)).toBeVisible();
    await schemas.closeSheet();
    await schemas.editField('color', { source: names.brand });
    await schemas.save();
    await schemas.goto(space.id);
    await expect(schemas.row(names.old)).toContainText('Not used any more, can be deleted');
    expect((await schemaNamed(api, space.id, names.page))?.fields?.map(it => it.source)).toEqual([names.brand, names.brand]);
  });

  test('choices that are all deprecated still open, and say what to use instead', async ({ page, api, space }) => {
    const names = { page: uniqueId('Page'), banner: uniqueId('Banner') };
    const gone = { deprecated: true, deprecatedDescription: 'Ask the design team' };
    await api.createSchema(space.id, { name: names.banner, type: 'node', displayName: 'Banner', ...gone });
    const fields = [{ name: 'body', kind: 'schemas', displayName: 'Body', schemas: [names.banner], required: true }];
    const schema = await api.createSchema(space.id, { name: names.page, type: 'root', displayName: 'Page', fields });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: names.page });
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);

    // The Add Schema menu of a field that allows nothing else.
    await contents.gotoDocument(space.id, home.id);
    await contents.blockField('Body').getByRole('button', { name: 'Add Schema at the end' }).click();
    await expect(page.getByRole('menuitem')).toHaveText([/^\s*Banner\s+Deprecated\s+Ask the design team\s*$/]);
    await expect(page.getByRole('menuitem')).toBeDisabled();
    await closeMenu(page);

    // With the keyboard alone: it is reached, for a screen reader to say, Enter adds nothing and Escape closes the menu.
    const add = contents.blockField('Body').getByRole('button', { name: 'Add Schema at the end' });
    await add.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    await expect(add).toBeFocused();
    await expect(contents.blocks(contents.blockField('Body'))).toHaveCount(0);

    // Nobody can fill it, so it is saved without a value though it is required; the schema editor says so.
    await contents.save();
    await schemas.gotoEditor(space.id, schema);
    await schemas.item('body').click();
    await expect(schemas.sheet.getByRole('switch', { name: 'Required' })).toBeChecked();
    await expect(schemas.sheet.getByText('Not applied: everything this field can hold is deprecated.')).toBeVisible();

    // The schemas a field allows: chosen there already, it can be taken out and put back.
    const allowed = schemas.sheet.getByLabel('Schema', { exact: true });
    await allowed.click();
    await expect(page.getByRole('option', { name: 'Banner' })).toHaveAccessibleName('Banner Deprecated Ask the design team');
    await expect(page.getByRole('option', { name: 'Banner' })).toBeEnabled();

    // Another field can not take it.
    await page.keyboard.press('Escape');
    await schemas.closeSheet();
    await schemas.addField('more');
    await schemas.sheet.getByLabel('Kind', { exact: true }).click();
    await page.getByRole('option', { name: 'Schemas (Multiple)' }).click();
    await allowed.click();
    await expect(page.getByRole('option', { name: 'Banner' })).toBeDisabled();
  });
});
