import { SchemasPage } from '../pages/schemas.page';
import { anonymousRequest, expect, test } from '../support/fixtures';
import { schemaNamed } from '../support/schemas';

const settings = { displayName: 'A Field', description: 'What it is for' };

/** One field of each kind with every setting of it, a plain one, and a deprecated one. */
const FIELDS = [
  { name: 'text', kind: 'text', ...settings, required: true, translatable: true, minLength: 2, maxLength: 50 },
  { name: 'textarea', kind: 'textarea', maxLength: 200 },
  { name: 'richtext', kind: 'richtext', translatable: true, minLength: 1 },
  { name: 'markdown', kind: 'markdown', maxLength: 500 },
  { name: 'number', kind: 'number', minValue: 0, maxValue: 10 },
  { name: 'color', kind: 'color' },
  { name: 'date', kind: 'date', minDate: '2026-01-01', maxDate: '2026-12-31' },
  { name: 'datetime', kind: 'datetime', translatable: true, maxDate: '2026-12-31T18:00' },
  { name: 'boolean', kind: 'boolean' },
  { name: 'option', kind: 'option', source: 'size', required: true },
  { name: 'options', kind: 'options', source: 'size', minValues: 1, maxValues: 2 },
  { name: 'link', kind: 'link' },
  { name: 'reference', kind: 'reference', path: 'posts' },
  { name: 'references', kind: 'references', maxValues: 3 },
  // Without a file type: the editor shows "Any File", which is not stored.
  { name: 'asset', kind: 'asset' },
  { name: 'assets', kind: 'assets', fileType: 'image', maxValues: 3 },
  { name: 'schema', kind: 'schema', schemas: ['card'] },
  { name: 'schemas', kind: 'schemas', schemas: ['card'], minValues: 1 },
  { name: 'oldTitle', kind: 'text', translatable: true, deprecated: true, deprecatedDescription: 'Use text' },
  { name: 'oldFile', kind: 'asset', deprecated: true },
];

const SCHEMAS = [
  { id: 'card', type: 'node', fields: [{ name: 'title', kind: 'text' }] },
  { id: 'page', type: 'root', displayName: 'Page', previewField: 'text', labels: ['site'], fields: FIELDS },
  {
    id: 'size',
    type: 'enum',
    displayName: 'Size',
    deprecated: true,
    deprecatedDescription: 'Use width',
    values: [
      { name: 'Small', value: 's' },
      { name: 'Large', value: 'l', deprecated: true, deprecatedDescription: 'Use small' },
    ],
  },
];

// What code pushes, what the editor saves and what a pull reads must be the same, or `schema diff` shows changes nobody
// made. Pre-check → action (the editor) → post-check (the export a pull reads, and the same push again).
test.describe('Schemas → code and editor', () => {
  test('a schema pushed from code and saved in the editor is exported as it was pushed', async ({
    page,
    api,
    space,
    playwright,
    baseURL,
  }) => {
    const { token } = await api.createToken(space.id, { name: 'CLI', type: 'management' });
    const client = await anonymousRequest(playwright, baseURL, { Authorization: `Bearer ${token}` });
    const url = `/api/management/v1/spaces/${space.id}/schemas`;
    const push = async () => (await client.post(url, { data: { schemas: SCHEMAS } })).json();
    const exported = async () => ((await (await client.get(url)).json()) as { id: string }[]).sort((a, b) => a.id.localeCompare(b.id));
    const schemas = new SchemasPage(page);
    try {
      // Pre-check: pushed, and exported as it is in the code.
      expect(await push()).toMatchObject({ counts: { created: 3 } });
      expect(await exported()).toEqual(SCHEMAS);
      const [stored, enumStored] = [(await schemaNamed(api, space.id, 'page'))!, (await schemaNamed(api, space.id, 'size'))!];

      // Action: every field is opened; a display name is typed and emptied, a switch is turned on and off again.
      await schemas.gotoEditor(space.id, stored);
      for (const { name } of FIELDS) {
        await schemas.item(name).click();
        await expect(schemas.sheetTitle).toHaveText('Edit Field');
        await schemas.closeSheet();
      }
      await schemas.editField('color', { displayName: 'Color', deprecated: true, deprecationMessage: 'Never saved' });
      await schemas.editField('color', { displayName: '', deprecated: false });
      await schemas.tab('Settings');
      await page.getByLabel('Description').fill('For a moment');
      await page.getByLabel('Description').fill('');
      await schemas.save();

      await schemas.gotoEditor(space.id, enumStored, 'enum');
      await schemas.editValue('s', { deprecated: true, deprecationMessage: 'Never saved' });
      await schemas.editValue('s', { deprecated: false });
      await schemas.save();

      // Post-check: both were saved, and nothing of it is a change for the code.
      for (const before of [stored, enumStored]) {
        const after = await schemaNamed(api, space.id, before.name);
        expect(after).toMatchObject({ id: before.id });
        expect((after as unknown as { updatedAt: string }).updatedAt).not.toBe((before as unknown as { updatedAt: string }).updatedAt);
      }
      expect(await exported()).toEqual(SCHEMAS);
      expect(await push()).toMatchObject({ counts: { created: 0, updated: 0, unchanged: 3 } });
    } finally {
      await client.dispose();
    }
  });
});
