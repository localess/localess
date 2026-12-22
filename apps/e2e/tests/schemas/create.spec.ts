import { cancel, expectRefused } from '../pages/dialogs';
import { expectToast } from '../pages/notifications';
import { SchemasPage } from '../pages/schemas.page';
import { expect, test, uniqueId } from '../support/fixtures';
import { schemaNamed, schemasOf } from '../support/schemas';

// Pre-check → action (UI) → post-check (the list, the editor, after a reload, the App API).
test.describe('Schemas → create', () => {
  test('creates a Root, a Node and an Enum schema; each opens its editor @smoke', async ({ page, api, space }) => {
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.goto(space.id);
    await expect(schemas.empty).toBeVisible();

    // Action → post-check, per type.
    for (const [type, apiType, editor] of [
      ['Root', 'root', 'comp'],
      ['Node', 'node', 'comp'],
      ['Enum', 'enum', 'enum'],
    ] as const) {
      const name = `My${type}`;
      await schemas.create({ displayName: `My ${type}`, type });
      await expect(schemas.row(name)).toContainText(type);
      expect(await schemaNamed(api, space.id, name)).toMatchObject({ type: apiType, displayName: `My ${type}` });
      await schemas.open(name);
      await expect(page).toHaveURL(new RegExp(`/schemas/${editor}/`));
      await expect(page.getByRole('tab', { name: editor === 'enum' ? 'Values' : 'Fields' })).toBeVisible();
      await schemas.goto(space.id);
    }
    await page.reload();
    await expect(schemas.rows).toHaveCount(3);
  });

  test('the ID follows the display name until edited, and can be normalized', async ({ page, api, space }) => {
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // Pre-check → action: typing a display name fills the ID.
    const form = await schemas.openCreate({ displayName: 'Landing Page' });
    const id = form.getByLabel('ID', { exact: true });
    await expect(id).toHaveValue('LandingPage');

    // Once edited, the ID stays; Normalize turns it into a valid one.
    await id.fill('my landing-page');
    await form.getByLabel('Display Name').fill('Something else');
    await expect(id).toHaveValue('my landing-page');
    await form.getByRole('button', { name: 'Normalize ID' }).click();
    const normalized = 'MyLandingPage';
    await expect(id).toHaveValue(normalized);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
    await expectToast(page, 'Schema has been created.');

    // Post-check
    expect(await schemaNamed(api, space.id, normalized)).toMatchObject({ displayName: 'Something else' });
  });

  test('refuses an ID that exists', async ({ page, api, space }) => {
    const name = uniqueId('Page');
    await api.createSchema(space.id, { name, type: 'root', displayName: 'Original' });
    const schemas = new SchemasPage(page);

    // Pre-check
    await schemas.goto(space.id);
    await expect(schemas.row(name)).toHaveCount(1);

    // Action
    const form = await schemas.openCreate({ displayName: 'Copy', id: name, type: 'Root' });

    // Post-check
    await expectRefused(form, form.getByLabel('ID', { exact: true }), 'The value is already reserved.');
    await cancel(form);
    expect((await schemasOf(api, space.id)).filter(it => it.name === name)).toHaveLength(1);
    expect(await schemaNamed(api, space.id, name)).toMatchObject({ displayName: 'Original' });
  });

  test('refuses an ID that takes the type name of another schema, in any case', async ({ page, api, space }) => {
    await api.createSchema(space.id, { name: 'hero-card', type: 'node' });
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // Action → post-check, for each clashing ID.
    const form = await schemas.openCreate({ displayName: 'Copy', type: 'Node' });
    const id = form.getByLabel('ID', { exact: true });
    for (const [clashing, message] of [
      ['HeroCard', "Takes the name HeroCard in types and components, as the schema 'hero-card' does."],
      ['herocard', "Takes the name Herocard in types and components, which differs only in case from HeroCard of the schema 'hero-card'."],
    ]) {
      await id.fill(clashing);
      await expectRefused(form, id, message);
    }
    await cancel(form);
    expect(await schemasOf(api, space.id)).toHaveLength(1);
  });

  test('refuses invalid and reserved IDs; cancelling creates nothing', async ({ page, api, space }) => {
    const schemas = new SchemasPage(page);
    await schemas.goto(space.id);

    // Pre-check: a valid ID can be saved.
    const form = await schemas.openCreate({ displayName: 'Valid', type: 'Node' });
    const id = form.getByLabel('ID', { exact: true });
    await expect(form.getByRole('button', { name: 'Save' })).toBeEnabled();

    // Action → post-check, for each invalid ID: its message, Save disabled.
    const pattern =
      'Should contain only a-z, A-Z, 0-9, dot (.), hyphen (-) and underscore (_). Should start with a letter and end with a letter or a digit.';
    for (const [invalid, message] of [
      ['LocalessHero', 'Names starting with Localess are reserved.'],
      ['localess-hero', 'Names starting with Localess are reserved.'],
      ['1Page', pattern],
      ['P', 'Minimum length is 2.'],
      ['with space', pattern],
      ['Page-', pattern],
      ['_Page', pattern],
    ]) {
      await id.fill(invalid);
      await test.step(invalid, () => expectRefused(form, id, message));
    }
    // The rule the server checks: -, _ and . inside a name are fine.
    for (const valid of ['hero-banner', 'hero_banner', 'blog.post', 'Content', 'locales-switcher']) {
      await id.fill(valid);
      await expect(form.getByRole('button', { name: 'Save' }), valid).toBeEnabled();
    }

    // Cancel
    await cancel(form);
    await expect(schemas.empty).toBeVisible();
    expect(await schemasOf(api, space.id)).toEqual([]);
  });
});
