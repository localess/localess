import { ContentsPage } from '../pages/contents.page';
import { cancel, closeDialog, dialog, rowMenu } from '../pages/dialogs';
import { SchemasPage } from '../pages/schemas.page';
import { CSRF } from '../support/app-api';
import { contentById } from '../support/contents';
import { expect, test, uniqueId } from '../support/fixtures';
import { saveSchemaAnyway, schemaNamed, schemasOf } from '../support/schemas';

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

    // Both dialogs say where it is used …
    const info = await schemas.deleteRefused(card);
    await expect(info).toContainText('its blocks could no longer be edited without it');
    await expect(info.getByRole('listitem').filter({ hasText: 'Fields' })).toContainText(/ › cards/);
    await cancel(info);
    const form = await schemas.openEditId(card, uniqueId('Renamed'));
    await expect(form).toContainText(/ › cards/);
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await cancel(form);
    // … and the server refuses too.
    const del = await request.delete(`/api/app/spaces/${space.id}/schemas/${used.id}`, { headers: CSRF });
    expect(del.status()).toBe(409);
    expect(await del.text()).toContain("field 'cards'");
    const rename = await request.put(`/api/app/spaces/${space.id}/schemas/${used.id}/name`, {
      headers: CSRF,
      data: { name: uniqueId('Renamed') },
    });
    expect(rename.status()).toBe(409);
    expect(await schemaNamed(api, space.id, card)).toMatchObject({ id: used.id });
    expect(await schemaNamed(api, space.id, card)).not.toHaveProperty('deprecated');
  });

  test('a schema only contents use: delete and edit ID explain why not, and mark it as deprecated instead', async ({
    page,
    api,
    space,
  }) => {
    const name = uniqueId('Page');
    const fields = [{ name: 'title', kind: 'text', displayName: 'Title', required: true }];
    const settings = { displayName: 'Landing Page', description: 'For campaigns', previewField: 'title' };
    await api.createSchema(space.id, { name, type: 'root', ...settings, fields });
    await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: name });
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // Delete: a dialog with the usage. Cancel changes nothing.
    let info = await schemas.deleteRefused(name, 'Landing Page');
    await expect(info).toContainText('its documents could no longer be edited without it');
    await expect(info.getByRole('listitem').filter({ hasText: 'Documents' })).toContainText('Home (home)');
    await cancel(info);

    // Edit ID: the dialog names the usage, says what to do and keeps Save disabled.
    const form = await schemas.openEditId(name, uniqueId('Renamed'));
    await expect(form).toContainText("The ID can't be changed while the Schema is in use.");
    await expect(form).toContainText('Create a new Schema with the new ID first.');
    await expect(form).toContainText('Home (home)');
    await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    await expect(form.getByRole('button', { name: 'Mark as Deprecated' })).toBeEnabled();
    await cancel(form);
    expect(await schemaNamed(api, space.id, name)).not.toHaveProperty('deprecated');

    // Action: deprecated from the dialog that refuses to delete it.
    info = await schemas.deleteRefused(name, 'Landing Page');
    await schemas.deprecateInstead(name, info);

    // Post-check: marked, also after a reload; nothing else of it changed.
    await expect(schemas.row(name)).toContainText('1 document left');
    await page.reload();
    await expect(schemas.row(name)).toContainText('Deprecated');
    expect(await schemaNamed(api, space.id, name)).toMatchObject({ ...settings, fields, deprecated: true });

    // It is still not deleted, and there is nothing more to mark.
    info = await schemas.deleteRefused(name, 'Landing Page');
    await expect(info).toContainText('It is deprecated already.');
    await expect(info.getByRole('button', { name: 'Mark as Deprecated' })).toHaveCount(0);
    await closeDialog(info);
    await expect(info).toBeHidden();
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
    await saveSchemaAnyway(api, space.id, root.id, { fields: body([]) });
    const schemas = new SchemasPage(page);
    const contents = new ContentsPage(page);

    // Delete: a dialog naming the document.
    await schemas.goto(space.id);
    const info = await schemas.deleteRefused(name, 'Banner');
    await expect(info.getByRole('listitem').filter({ hasText: /Documents with its blocks\s+1/ })).toContainText('Home (home)');
    await cancel(info);

    // Edit ID: the same document, and Save disabled.
    const form = await schemas.openEditId(name, uniqueId('Renamed'));
    await expect(form.getByRole('listitem').filter({ hasText: /Documents with its blocks\s+1/ })).toContainText('Home (home)');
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
