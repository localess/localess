import type { Request } from '@playwright/test';

import { ContentsPage } from '../pages/contents.page';
import { answerConfirm, choose } from '../pages/dialogs';
import { SchemasPage } from '../pages/schemas.page';
import type { AppApi } from '../support/app-api';
import { expect, test, type TestSpace, uniqueId } from '../support/fixtures';
import { schemaNamed } from '../support/schemas';

/** A Root schema to edit, with a document that uses it (to see the fields in the content editor). */
async function rootWithDocument(api: AppApi, space: TestSpace, fields: { name: string; kind: string }[] = []) {
  const name = uniqueId('Page');
  const schema = await api.createSchema(space.id, { name, type: 'root', displayName: 'Page', fields });
  const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: name });
  return { schema, doc, name };
}

// Pre-check → action (UI, then Save) → post-check (the editor, after a reload, the App API, the content editor).
// Space: English and German.
test.describe('Schemas → fields', () => {
  test.beforeEach(async ({ api, space }) => {
    await api.addLocale(space.id, 'de');
  });

  test('adds fields: Text by default, in order, kept only on Save @smoke', async ({ page, api, space }) => {
    const { schema, name } = await rootWithDocument(api, space);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect.poll(() => schemas.itemNames()).toEqual([]);

    // Action
    await schemas.addField('title');
    await schemas.closeSheet();
    await schemas.addField('summary');
    await schemas.closeSheet();

    // Post-check: in the editor, not stored before Save; stored in order after it.
    await expect(schemas.item('title')).toContainText('Text');
    expect((await schemaNamed(api, space.id, name))?.fields ?? []).toEqual([]);
    await schemas.save();
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'summary']);
    expect((await schemaNamed(api, space.id, name))?.fields?.map(it => [it.name, it.kind])).toEqual([
      ['title', 'text'],
      ['summary', 'text'],
    ]);
  });

  test('edits a field: kind, display name, required, translatable, description; the content editor follows', async ({
    page,
    api,
    space,
  }) => {
    const { schema, doc, name } = await rootWithDocument(api, space, [
      { name: 'title', kind: 'text' },
      { name: 'price', kind: 'text' },
      { name: 'sku', kind: 'text' },
    ]);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect(schemas.item('price')).toContainText('Text');

    // Action
    await schemas.editField('title', { displayName: 'Title', translatable: true, required: true });
    await schemas.editField('price', { kind: 'Number', displayName: 'Price', description: 'In EUR' });
    await schemas.editField('sku', { displayName: 'SKU' });
    await expect(schemas.item('title')).toContainText('Translatable');
    await expect(schemas.item('title')).toContainText('Required');
    await expect(schemas.item('price')).toContainText('Number');
    await schemas.save();

    // Post-check: the editor after a reload, the API.
    await page.reload();
    await expect(schemas.item('title')).toContainText('Title');
    await expect(schemas.item('title')).toContainText('Translatable');
    await expect(schemas.item('title')).toContainText('Required');
    await expect(schemas.item('price')).toContainText('Price');
    await expect(schemas.item('price')).toContainText('Number');
    await expect(schemas.item('sku')).toContainText('SKU');
    expect((await schemaNamed(api, space.id, name))?.fields).toEqual([
      expect.objectContaining({ name: 'title', kind: 'text', displayName: 'Title', translatable: true, required: true }),
      expect.objectContaining({ name: 'price', kind: 'number', displayName: 'Price', description: 'In EUR' }),
      expect.objectContaining({ name: 'sku', kind: 'text', displayName: 'SKU' }),
    ]);

    // Post-check: the content editor uses the labels, a number input, the required rule and translatability.
    const contents = new ContentsPage(page);
    await contents.gotoDocument(space.id, doc.id);
    await expect(contents.field('Price')).toHaveAttribute('type', 'number');
    await contents.field('SKU').fill('SKU-1');
    await contents.saveExpectInvalid();
    await contents.field('Title').fill('Hello');
    await contents.save();
    await contents.editorLocale('German');
    await expect(contents.field('Title')).toBeEnabled();
    await expect(contents.field('SKU')).toBeDisabled();
  });

  test('sets the limits of lists and dates, refuses impossible ones, and keeps a Date and Time field as it is', async ({
    page,
    api,
    space,
  }) => {
    const name = uniqueId('Page');
    const schema = await api.createSchema(space.id, {
      name,
      type: 'root',
      displayName: 'Page',
      fields: [
        { name: 'gallery', kind: 'assets' },
        { name: 'day', kind: 'date' },
        { name: 'starts', kind: 'datetime', translatable: true },
      ],
    });
    const schemas = new SchemasPage(page);
    const field = async (it: string) => (await schemaNamed(api, space.id, name))?.fields?.find(f => f.name === it);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect(schemas.item('gallery')).not.toContainText('Max Values');
    expect(await field('gallery')).toMatchObject({ kind: 'assets' });

    // Action: limits no value can satisfy. Post-check: said in the panel, nothing stored.
    await schemas.editField('gallery', { minValues: '3', maxValues: '1' });
    await schemas.item('gallery').click();
    await expect(schemas.sheet.getByText('Field minValues (3) is greater than maxValues (1)')).toBeVisible();
    await schemas.closeSheet();
    await expect(schemas.saveButton).toBeDisabled();
    await schemas.editField('day', { earliest: '2026-12-31', latest: '2026-01-01' });
    await schemas.item('day').click();
    await expect(schemas.sheet.getByText('Earliest is after Latest: no value can satisfy both.')).toBeVisible();
    await schemas.closeSheet();
    await expect(schemas.saveButton).toBeDisabled();
    expect(await field('day')).not.toHaveProperty('minDate');

    // Action: possible ones. Post-check: badges, stored, and there after a reload.
    await schemas.editField('gallery', { minValues: '1', maxValues: '5' });
    await schemas.editField('day', { earliest: '2026-01-01', latest: '2026-12-31' });
    await schemas.editField('starts', { latest: '2026-05-05T18:00' });
    await schemas.save();
    await page.reload();
    await expect(schemas.item('gallery')).toContainText('Max Values: 5');
    await expect(schemas.item('day')).toContainText('Earliest: 2026-01-01');
    await expect(schemas.item('starts')).toContainText('Latest: 2026-05-05 18:00');
    expect(await field('gallery')).toMatchObject({ minValues: 1, maxValues: 5 });
    expect(await field('day')).toMatchObject({ minDate: '2026-01-01', maxDate: '2026-12-31' });
    expect(await field('starts')).toMatchObject({ kind: 'datetime', translatable: true, maxDate: '2026-05-05T18:00' });

    // Another kind of date: the panel shows the limits it stores, in the new kind's format.
    await schemas.item('day').click();
    await choose(page, schemas.sheet.getByLabel('Kind', { exact: true }), 'Date and Time');
    await expect(schemas.sheet.getByLabel('Earliest', { exact: true })).toHaveValue('2026-01-01T00:00');
    await expect(schemas.sheet.getByLabel('Latest', { exact: true })).toHaveValue('2026-12-31T23:59');
    await choose(page, schemas.sheet.getByLabel('Kind', { exact: true }), 'Date');
    await expect(schemas.sheet.getByLabel('Earliest', { exact: true })).toHaveValue('2026-01-01');
    await expect(schemas.sheet.getByLabel('Latest', { exact: true })).toHaveValue('2026-12-31');
    await schemas.closeSheet();

    // An emptied date is no limit.
    await schemas.editField('day', { earliest: '' });
    await schemas.save();
    await expect.poll(() => field('day')).not.toHaveProperty('minDate');
    expect(await field('day')).toMatchObject({ maxDate: '2026-12-31' });
  });

  test('a kind chosen with the keyboard brings its settings, which Save stores', async ({ page, api, space }) => {
    const { schema, name } = await rootWithDocument(api, space, [{ name: 'price', kind: 'text' }]);
    const schemas = new SchemasPage(page);
    const price = async () => (await schemaNamed(api, space.id, name))?.fields?.[0];
    const kind = schemas.sheet.getByLabel('Kind', { exact: true });

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await schemas.item('price').click();
    await expect(kind).toContainText('Text');
    await expect(schemas.sheet.getByLabel('Max Length')).toBeVisible();
    expect(await price()).toEqual({ name: 'price', kind: 'text' });

    // Action: no mouse: down to Number, the open list's active option, and Enter.
    await kind.focus();
    await page.keyboard.press('Enter');
    const number = page.getByRole('option', { name: 'Number', exact: true });
    await expect(number).toBeVisible();
    const numberId = (await number.getAttribute('id'))!;
    await expect(async () => {
      await page.keyboard.press('ArrowDown');
      await expect(kind).toHaveAttribute('aria-activedescendant', numberId, { timeout: 200 });
    }).toPass({ timeout: 15_000, intervals: [50] });
    await page.keyboard.press('Enter');
    await expect(kind).toContainText('Number');
    await expect(schemas.sheet.getByLabel('Max Length')).toHaveCount(0);
    await schemas.sheet.getByLabel('Min Value').fill('3');
    await schemas.closeSheet();
    await schemas.save();

    // Post-check: in the panel after a reload, and stored.
    await page.reload();
    await schemas.item('price').click();
    await expect(schemas.sheet.getByLabel('Min Value')).toHaveValue('3');
    expect(await price()).toEqual({ name: 'price', kind: 'number', minValue: 3 });
  });

  test('refuses invalid field names', async ({ page, api, space }) => {
    const { schema, name } = await rootWithDocument(api, space, [{ name: 'title', kind: 'text' }]);
    const schemas = new SchemasPage(page);
    await schemas.gotoEditor(space.id, schema);
    const add = page.getByRole('button', { name: 'Add', exact: true });

    // Pre-check: a valid name can be added.
    await schemas.newFieldInput.fill('validName');
    await expect(add).toBeEnabled();

    // Action → post-check, for each invalid name.
    for (const invalid of ['Title', 'a', '_id', 'title', 'with space', 'name_i18n_x', '1field']) {
      await schemas.newFieldInput.fill(invalid);
      await schemas.newFieldInput.blur();
      await expect(add, invalid).toBeDisabled();
    }
    await expect.poll(() => schemas.itemNames()).toEqual(['title']);
    // Nothing reached the schema.
    expect((await schemaNamed(api, space.id, name))?.fields?.map(it => it.name)).toEqual(['title']);
  });

  test('deletes a field; the content editor no longer shows it', async ({ page, api, space }) => {
    const { schema, doc, name } = await rootWithDocument(api, space, [
      { name: 'title', kind: 'text' },
      { name: 'obsolete', kind: 'text' },
    ]);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'obsolete']);

    // Action
    await schemas.deleteField('obsolete');
    await schemas.save();

    // Post-check
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['title']);
    expect((await schemaNamed(api, space.id, name))?.fields?.map(it => it.name)).toEqual(['title']);
    const contents = new ContentsPage(page);
    await contents.gotoDocument(space.id, doc.id);
    await expect(contents.field('title')).toBeVisible();
    await expect(contents.field('obsolete')).toHaveCount(0);
  });

  test('reorders fields by drag and drop', async ({ page, api, space }) => {
    const { schema, doc, name } = await rootWithDocument(api, space, [
      { name: 'first', kind: 'text' },
      { name: 'second', kind: 'text' },
      { name: 'third', kind: 'text' },
    ]);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);
    await expect.poll(() => schemas.itemNames()).toEqual(['first', 'second', 'third']);

    // Action: "third" to the top.
    await schemas.moveField('third', 'first');
    await expect.poll(() => schemas.itemNames()).toEqual(['third', 'first', 'second']);
    await schemas.save();

    // Post-check: after a reload, the API and the content editor's order.
    await page.reload();
    await expect.poll(() => schemas.itemNames()).toEqual(['third', 'first', 'second']);
    expect((await schemaNamed(api, space.id, name))?.fields?.map(it => it.name)).toEqual(['third', 'first', 'second']);
    const contents = new ContentsPage(page);
    await contents.gotoDocument(space.id, doc.id);
    const inputs = page.getByRole('textbox');
    await expect(inputs).toHaveCount(3);
    for (const [index, label] of ['third', 'first', 'second'].entries()) await expect(inputs.nth(index)).toHaveAccessibleName(label);
  });

  test('leaving with unsaved changes asks first; Save keeps them', async ({ page, api, space }) => {
    const { schema, name } = await rootWithDocument(api, space, [{ name: 'title', kind: 'text' }]);
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.gotoEditor(space.id, schema);

    // Action: change, then try to leave; stay.
    await schemas.editField('title', { displayName: 'Headline' });
    const asked = answerConfirm(page, false);
    await page.getByRole('button', { name: 'Back to Schemas' }).click();

    // Post-check: asked, still in the editor, the change still there and not stored; stored after Save.
    expect(await asked).toContain('unsaved changes');
    await expect(page).toHaveURL(/\/schemas\/comp\//);
    await expect(schemas.item('title')).toContainText('Headline');
    expect((await schemaNamed(api, space.id, name))?.fields?.[0].displayName).toBeUndefined();
    await schemas.save();
    expect((await schemaNamed(api, space.id, name))?.fields?.[0].displayName).toBe('Headline');
  });

  test('keeps unsaved changes when someone saves another schema of the space', async ({ page, api, space }) => {
    const { schema, name } = await rootWithDocument(api, space, [{ name: 'title', kind: 'text' }]);
    const other = await api.createSchema(space.id, { name: uniqueId('Other'), type: 'node' });
    const schemas = new SchemasPage(page);

    // Pre-check: an unsaved new field.
    await schemas.gotoEditor(space.id, schema);
    await schemas.addField('unsaved');
    await schemas.closeSheet();
    await expect.poll(() => schemas.itemNames()).toEqual(['title', 'unsaved']);

    // Action: a colleague saves another schema; the editor refetches the space's schemas (a live update). The editor is
    // idle, so the next read of the list is that refetch, made after the change was stored. Waited for until it ends,
    // its body not read: Chromium sometimes reports a read the page has used as aborted (`response.finished()` then
    // never settles, and the body is gone).
    const refetched = new Promise<void>(resolve => {
      const ended = async (request: Request) => {
        if (request.method() !== 'GET' || new URL(request.url()).pathname !== `/api/app/spaces/${space.id}/schemas`) return;
        if ((await request.response())?.status() !== 200) return;
        page.off('requestfinished', ended).off('requestfailed', ended);
        resolve();
      };
      page.on('requestfinished', ended).on('requestfailed', ended);
    });
    await api.send('put', `/api/app/spaces/${space.id}/schemas/${other.id}`, { displayName: 'Changed elsewhere' });
    await refetched;
    // Two frames: Angular has applied the new list (and would have reloaded the form) by then.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    // Post-check: the unsaved field is still there, and Save stores it.
    expect(await schemas.itemNames()).toEqual(['title', 'unsaved']);
    await schemas.save();
    expect((await schemaNamed(api, space.id, name))?.fields?.map(it => it.name)).toEqual(['title', 'unsaved']);
  });
});
