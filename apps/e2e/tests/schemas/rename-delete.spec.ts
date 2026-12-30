import { ContentsPage } from '../pages/contents.page';
import { cancel, closeDialog, dialog, rowMenu } from '../pages/dialogs';
import { SchemasPage } from '../pages/schemas.page';
import { CSRF } from '../support/app-api';
import { contentById } from '../support/contents';
import { expect, test, uniqueId } from '../support/fixtures';
import { schemaNamed, schemasOf } from '../support/schemas';

// Pre-check → action (row menu) → post-check (the list, after a reload, the App API).
test.describe('Schemas → edit ID and delete', () => {
  test('renames an unused schema: same id, new name', async ({ page, api, space }) => {
    const name = uniqueId('Page');
    const newName = uniqueId('Landing');
    const schema = await api.createSchema(space.id, { name, type: 'root' });
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.goto(space.id);
    await expect(schemas.row(name)).toBeVisible();

    // Action
    await schemas.editId(name, newName);

    // Post-check
    await expect(schemas.row(newName)).toBeVisible();
    await expect(schemas.row(name)).toHaveCount(0);
    await page.reload();
    await expect(schemas.row(newName)).toBeVisible();
    expect(await schemaNamed(api, space.id, newName)).toMatchObject({ id: schema.id });
    expect(await schemaNamed(api, space.id, name)).toBeUndefined();
  });

  test('refuses renaming to an ID that exists', async ({ page, api, space }) => {
    const first = uniqueId('First');
    const second = uniqueId('Second');
    await api.createSchema(space.id, { name: first, type: 'node' });
    await api.createSchema(space.id, { name: second, type: 'node' });
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // Action
    const form = await schemas.openEditId(second, first);
    await form.getByLabel('Id', { exact: true }).blur();

    // Post-check
    await expect(form.getByText('The value is already reserved.')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await form.getByRole('button', { name: 'Cancel' }).click();
    expect((await schemasOf(api, space.id)).map(it => it.name).sort()).toEqual([first, second].sort());
  });

  test('a schema another schema uses can be neither renamed nor deleted', async ({ page, api, space, request }) => {
    const card = uniqueId('Card');
    const used = await api.createSchema(space.id, { name: card, type: 'node' });
    await api.createSchema(space.id, {
      name: uniqueId('Page'),
      type: 'root',
      fields: [{ name: 'cards', kind: 'schemas', schemas: [card] }],
    });
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // The menu items are disabled …
    await schemas.expectMenu(card, false);
    // … and the server refuses too, saying where it is used.
    const del = await request.delete(`/api/app/spaces/${space.id}/schemas/${used.id}`, { headers: CSRF });
    expect(del.status()).toBe(409);
    expect(await del.text()).toContain("field 'cards'");
    const rename = await request.put(`/api/app/spaces/${space.id}/schemas/${used.id}/name`, {
      headers: CSRF,
      data: { name: uniqueId('Renamed') },
    });
    expect(rename.status()).toBe(409);
    expect(await schemaNamed(api, space.id, card)).toMatchObject({ id: used.id });
  });

  test('a schema only contents use: delete and edit ID explain why not', async ({ page, api, space }) => {
    const name = uniqueId('Page');
    await api.createSchema(space.id, { name, type: 'root' });
    await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: name });
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // Delete: a dialog with the usage, and only Close.
    await schemas.expectMenu(name, true);
    await rowMenu(page, schemas.row(name), 'Delete');
    const info = await dialog(page, 'Delete Schema');
    await expect(info).toContainText(`Schema '${name}' can not be deleted while it is in use.`);
    await expect(info).toContainText('Home');
    await expect(info.getByRole('button', { name: 'OK' })).toHaveCount(0);
    await closeDialog(info);
    await expect(info).toBeHidden();

    // Edit ID: the dialog names the usage and keeps Save disabled.
    const form = await schemas.openEditId(name, uniqueId('Renamed'));
    await expect(form).toContainText('The ID can not be changed while the Schema is in use.');
    await expect(form).toContainText('Home (home)');
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await form.getByRole('button', { name: 'Cancel' }).click();
    expect(await schemaNamed(api, space.id, name)).toBeDefined();
  });

  test('a schema no field allows any more, whose blocks a document holds: neither, until they are removed', async ({
    page,
    api,
    space,
    request,
  }) => {
    const name = uniqueId('Banner');
    const banner = await api.createSchema(space.id, { name, type: 'node', displayName: 'Banner' });
    const body = (schemas: string[]) => [{ name: 'body', kind: 'schemas', displayName: 'Body', schemas }];
    const root = await api.createSchema(space.id, { name: uniqueId('Page'), type: 'root', fields: body([name]) });
    const home = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: root.name });
    await api.saveDocumentData(space.id, home, { body: [{ _id: uniqueId('b-'), _schema: name }] });
    await api.send('put', `/api/app/spaces/${space.id}/schemas/${root.id}`, { fields: body([]) });
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);

    // Delete: a dialog naming the document, and only Close.
    await schemas.goto(space.id);
    await rowMenu(page, schemas.row(name), 'Delete');
    const info = await dialog(page, 'Delete Schema');
    await expect(info).toContainText(`Schema '${name}' can not be deleted while it is in use.`);
    await expect(info).toContainText('Blocks in 1 document:');
    await expect(info).toContainText('Home (home)');
    await expect(info.getByRole('button', { name: 'OK' })).toHaveCount(0);
    await closeDialog(info);
    await expect(info).toBeHidden();

    // Edit ID: the same document, and Save disabled.
    const form = await schemas.openEditId(name, uniqueId('Renamed'));
    await expect(form).toContainText('Blocks in 1 document:');
    await expect(form).toContainText('Home (home)');
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await form.getByRole('button', { name: 'Cancel' }).click();

    // The server refuses too, and nothing changed.
    const url = `/api/app/spaces/${space.id}/schemas/${banner.id}`;
    const del = await request.delete(url, { headers: CSRF });
    expect(del.status()).toBe(409);
    expect(await del.text()).toContain('blocks in 1 document: Home (home)');
    const rename = await request.put(`${url}/name`, { headers: CSRF, data: { name: uniqueId('Renamed') } });
    expect(rename.status()).toBe(409);
    expect(await schemaNamed(api, space.id, name)).toMatchObject({ id: banner.id });

    // Action: remove the block in the editor, then delete the schema.
    await contents.gotoDocument(space.id, home.id);
    const rows = contents.blocks(contents.blockField('Body'));
    await expect(rows).toHaveCount(1);
    await rows.first().getByRole('button', { name: 'Delete', exact: true }).click();
    await contents.save();
    expect((await contentById(api, space.id, home.id)).data?.['body'] ?? []).toEqual([]);
    await schemas.goto(space.id);
    await schemas.delete(name);

    // Post-check
    await expect(schemas.row(name)).toHaveCount(0);
    await page.reload();
    await expect(schemas.row(root.name)).toBeVisible();
    await expect(schemas.row(name)).toHaveCount(0);
    expect(await schemaNamed(api, space.id, name)).toBeUndefined();
  });

  test('deletes an unused schema; cancelling keeps it @smoke', async ({ page, api, space }) => {
    const keep = uniqueId('Keep');
    const drop = uniqueId('Drop');
    await api.createSchema(space.id, { name: keep, type: 'node' });
    await api.createSchema(space.id, { name: drop, type: 'node' });
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.goto(space.id);
    await expect(schemas.rows).toHaveCount(2);

    // Action: cancel once, then delete.
    await rowMenu(page, schemas.row(keep), 'Delete');
    await cancel(await dialog(page, 'Delete Schema'));
    expect((await schemasOf(api, space.id)).map(it => it.name).sort()).toEqual([drop, keep].sort());
    await schemas.delete(drop);

    // Post-check
    await expect(schemas.row(drop)).toHaveCount(0);
    await page.reload();
    await expect(schemas.row(keep)).toBeVisible();
    expect((await schemasOf(api, space.id)).map(it => it.name)).toEqual([keep]);
  });
});
