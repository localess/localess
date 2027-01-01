import { randomUUID } from 'node:crypto';

import { ContentsPage } from '../pages/contents.page';
import { contentById, pageSchema } from '../support/contents';
import { pngFile } from '../support/files';
import { expect, test, uniqueId } from '../support/fixtures';
import { PreviewSite, syncedBlocksPage, syncedListsPage, syncedPage } from '../support/preview-site';

// The Visual Editor previews the customer's site (an environment) next to the form. The site here is served by the
// test on 127.0.0.1 and loads the app's sync script (/scripts/sync-v1.js) like a real site would.
test.describe('Contents → Visual Editor', () => {
  let site: PreviewSite;
  test.beforeEach(async () => {
    site = await PreviewSite.start();
  });
  test.afterEach(async () => {
    await site.close();
  });

  test('previews the environment URL for the document, per locale', async ({ page, api, space }) => {
    await api.addLocale(space.id, 'de');
    await api.addEnvironment(space.id, { name: 'Staging', url: site.url });
    const schema = await pageSchema(api, space);
    const blog = await api.createFolder(space.id, { name: 'Blog', slug: 'blog' });
    const doc = await api.createDocument(space.id, { name: 'Hello', slug: 'hello', schema: schema.name, parentId: blog.id });
    const contents = new ContentsPage(page);
    const preview = contents.preview;

    // Pre-check: form mode, no preview.
    await contents.gotoDocument(space.id, doc.id);
    await expect(preview).toHaveCount(0);

    // Action: the Visual Editor. Post-check: the environment URL plus the full slug; German adds `de/`.
    await contents.openVisualEditor();
    await expect(preview).toHaveAttribute('src', `${site.url}blog/hello`);
    await expect.poll(() => site.requests).toContain('/blog/hello');
    await contents.editorLocale('German');
    await expect(preview).toHaveAttribute('src', `${site.url}de/blog/hello`);
  });

  test('a site without locales in its URLs: every locale opens the same page, which shows the text of the one edited', async ({
    page,
    api,
    space,
    baseURL,
  }) => {
    await api.addLocale(space.id, 'de');
    await api.addEnvironment(space.id, { name: 'Local', url: `${site.url}{slug}` });
    const schema = await pageSchema(api, space);
    const blog = await api.createFolder(space.id, { name: 'Blog', slug: 'blog' });
    const doc = await api.createDocument(space.id, { name: 'Hello', slug: 'hello', schema: schema.name, parentId: blog.id });
    await api.saveDocumentData(space.id, doc, { title: 'Hello', title_i18n_de: 'Hallo' });
    site.serve(syncedPage(new URL(baseURL!).origin, { id: doc.id, schema: schema.name }, 'Hello'));
    const contents = new ContentsPage(page);

    // Pre-check: the default locale.
    await contents.gotoDocument(space.id, doc.id);
    await contents.openVisualEditor();
    const title = contents.previewFrame.locator('#title');
    await expect(contents.preview).toHaveAttribute('src', `${site.url}blog/hello`);
    await expect(contents.previewFrame.locator('main[data-ll-hook="true"]')).toBeAttached();
    await expect(title).toHaveText('Hello');

    // Action → post-check: German text on the same page, which is not loaded again; and back.
    await contents.editorLocale('German');
    await expect(title).toHaveText('Hallo');
    await expect(contents.preview).toHaveAttribute('src', `${site.url}blog/hello`);
    await contents.editorLocale('English');
    await expect(title).toHaveText('Hello');
    expect(site.requests.filter(it => it.includes('hello'))).toEqual(['/blog/hello']);
  });

  test('a synced page shows edits as they are typed, and a click on it selects the field @smoke', async ({ page, api, space, baseURL }) => {
    await api.addEnvironment(space.id, { name: 'Local', url: site.url });
    const schema = await pageSchema(api, space);
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    await api.saveDocumentData(space.id, doc, { title: 'Stored title' });
    site.serve(syncedPage(new URL(baseURL!).origin, { id: doc.id, schema: schema.name }, 'Stored title'));
    const contents = new ContentsPage(page);

    // Pre-check: the page loads and connects.
    await contents.gotoDocument(space.id, doc.id);
    await contents.openVisualEditor();
    const frame = contents.previewFrame;
    await expect(frame.locator('#title')).toHaveText('Stored title');
    await expect(frame.locator('main[data-ll-hook="true"]')).toBeAttached();

    // Action: type in the form. Post-check: the page follows before anything is saved.
    await contents.field('Title').fill('Typed live');
    await expect(frame.locator('#title')).toHaveText('Typed live');

    // Action: click the title on the page. Post-check: the form's field gets the focus.
    await contents.field('Title').blur();
    await frame.locator('#title').click();
    await expect(contents.field('Title')).toBeFocused();
  });

  test('a link, a reference and an image picked in the form resolve on the page before anything is saved', async ({
    page,
    api,
    space,
    baseURL,
  }) => {
    const schema = await pageSchema(api, space, [
      { name: 'title', kind: 'text', displayName: 'Title' },
      { name: 'cta', kind: 'link', displayName: 'Button' },
      { name: 'author', kind: 'reference', displayName: 'Author' },
      { name: 'image', kind: 'asset', displayName: 'Image' },
    ]);
    // None of them published: the editor shows drafts.
    await api.createDocument(space.id, { name: 'Pricing', slug: 'pricing', schema: schema.name });
    const ann = await api.createDocument(space.id, { name: 'Ann', slug: 'ann', schema: schema.name });
    await api.saveDocumentData(space.id, ann, { title: 'Ann Lee' });
    const hero = await api.uploadAsset(space.id, pngFile('hero.png'));
    await api.send('patch', `/api/app/spaces/${space.id}/assets/${hero.id}`, { alt: 'A mountain' });
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    await api.saveDocumentData(space.id, doc, { title: 'Home' });
    await api.addEnvironment(space.id, { name: 'Local', url: site.url });
    site.serve(syncedListsPage(new URL(baseURL!).origin, { id: doc.id, schema: schema.name }));
    const resolved: unknown[] = [];
    page.on('request', request => {
      if (request.url().endsWith('/contents/resolve')) resolved.push(request.postDataJSON());
    });
    const contents = new ContentsPage(page);
    const frame = contents.previewFrame;

    // Pre-check: connected, nothing picked, so nothing was asked for.
    await contents.gotoDocument(space.id, doc.id);
    await contents.openVisualEditor();
    for (const id of ['link', 'author', 'image']) await expect(frame.locator(`#${id}`)).toHaveText('none');
    expect(resolved).toEqual([]);

    // Action: pick each. Post-check: the page shows what it points to.
    const button = contents.blockField('Button');
    await button.getByRole('button', { name: 'Change link type' }).click();
    await page.getByRole('menuitemradio', { name: 'Internal Reference' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await button.getByRole('combobox').click();
    await page.getByRole('option', { name: 'Pricing | pricing', exact: true }).click();
    await expect(frame.locator('#link')).toHaveText('pricing');
    await contents.pickDocuments('Add Reference', ['Ann']);
    await expect(frame.locator('#author')).toHaveText('Ann Lee');
    await contents.pickAssets('Add Asset', ['hero.png']);
    await expect(frame.locator('#image')).toHaveText('A mountain');
    await expect(frame.locator('#link')).toHaveText('pricing');

    // Typing asks for nothing more: one request per pick.
    await contents.field('Title').fill('Typed live');
    expect(resolved).toHaveLength(3);
    expect((await contentById(api, space.id, doc.id)).data).not.toHaveProperty('cta');
  });

  test("the selected block's toolbar on the page moves, duplicates and deletes it; hovering highlights both sides", async ({
    page,
    api,
    space,
    baseURL,
  }) => {
    const card = uniqueId('Card');
    await api.createSchema(space.id, {
      name: card,
      type: 'node',
      displayName: 'Card',
      fields: [{ name: 'heading', kind: 'text', displayName: 'Heading' }],
    });
    const schema = await pageSchema(api, space, [{ name: 'body', kind: 'schemas', displayName: 'Body', schemas: [card] }]);
    const doc = await api.createDocument(space.id, { name: 'Landing', slug: 'landing', schema: schema.name });
    const body = ['First', 'Second', 'Third'].map(heading => ({ _id: randomUUID(), _schema: card, heading }));
    await api.saveDocumentData(space.id, doc, { body });
    await api.addEnvironment(space.id, { name: 'Local', url: site.url });
    site.serve(syncedBlocksPage(new URL(baseURL!).origin, { id: doc.id, schema: schema.name }, body));
    const contents = new ContentsPage(page);
    const frame = contents.previewFrame;
    const sections = frame.locator('section[data-ll-id]');
    const headings = () => sections.locator('h2').allInnerTexts();
    const toolbar = frame.getByRole('toolbar', { name: 'Block actions' });
    const stored = async () => ((await contentById(api, space.id, doc.id)).data!.body as typeof body).map(it => it.heading);

    // Pre-check: the page shows the stored blocks, connected; no toolbar before a block is selected.
    await contents.gotoDocument(space.id, doc.id);
    await contents.openVisualEditor();
    await expect.poll(headings).toEqual(['First', 'Second', 'Third']);
    await expect(frame.locator('main[data-ll-hook="true"]')).toBeAttached();
    await expect(toolbar).toBeHidden();

    // Hover a block in the form: the page highlights it. Hover it on the page: the form marks it.
    // The form's rows show the schema, not the heading: by position.
    const formBlock = (index: number) => contents.blocks(contents.blockField('Body')).nth(index);
    // Highlights are only visual (no accessible state): checked by their classes.
    await formBlock(1).hover();
    await expect(sections.nth(1)).toHaveClass(/ll-hover-highlight/);
    await sections.nth(2).hover();
    await expect(formBlock(2)).toHaveClass(/border-primary/);

    // Select the first block: no Move up for it.
    await sections.nth(0).click();
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole('button')).toHaveCount(3);
    await expect(toolbar.getByRole('button', { name: 'Move up' })).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Move down' })).toBeVisible();

    // Action: Move down. Post-check: the page and the form follow; nothing is stored before Save.
    await toolbar.getByRole('button', { name: 'Move down' }).click();
    await expect.poll(headings).toEqual(['Second', 'First', 'Third']);
    await expect(toolbar.getByRole('button', { name: 'Move up' })).toBeVisible();
    expect(await stored()).toEqual(['First', 'Second', 'Third']);

    // Action: Duplicate. Post-check: a copy right after it.
    await toolbar.getByRole('button', { name: 'Duplicate' }).click();
    await expect.poll(headings).toEqual(['Second', 'First', 'First', 'Third']);

    // Action: Delete takes a second click.
    await toolbar.getByRole('button', { name: 'Delete' }).click();
    await expect(toolbar.getByRole('button', { name: 'Confirm delete' })).toBeVisible();
    expect(await headings()).toHaveLength(4);
    await toolbar.getByRole('button', { name: 'Confirm delete' }).click();
    await expect.poll(headings).toHaveLength(3);
    await expect(toolbar).toBeHidden();

    // Post-check: saved, in the page's order, the copy with its own id.
    await contents.save();
    const saved = (await contentById(api, space.id, doc.id)).data!.body as typeof body;
    expect(saved.map(it => it.heading)).toEqual(await headings());
    expect(new Set(saved.map(it => it._id)).size).toBe(3);
  });

  test('a viewer selects blocks on the page and in the form, with no toolbar on them', async ({
    api,
    space,
    baseURL,
    createUser,
    signInAs,
  }) => {
    const card = uniqueId('Card');
    await api.createSchema(space.id, {
      name: card,
      type: 'node',
      displayName: 'Card',
      fields: [{ name: 'heading', kind: 'text', displayName: 'Heading' }],
    });
    const schema = await pageSchema(api, space, [{ name: 'body', kind: 'schemas', displayName: 'Body', schemas: [card] }]);
    const doc = await api.createDocument(space.id, { name: 'Landing', slug: 'landing', schema: schema.name });
    const body = ['First', 'Second'].map(heading => ({ _id: randomUUID(), _schema: card, heading }));
    await api.saveDocumentData(space.id, doc, { body });
    await api.addEnvironment(space.id, { name: 'Local', url: site.url });
    site.serve(syncedBlocksPage(new URL(baseURL!).origin, { id: doc.id, schema: schema.name }, body));
    const page = await signInAs(await createUser({ role: 'viewer' }));
    const contents = new ContentsPage(page);
    const sections = contents.previewFrame.locator('section[data-ll-id]');

    // Pre-check: the page is connected.
    await contents.gotoDocument(space.id, doc.id);
    await contents.openVisualEditor();
    await expect(contents.previewFrame.locator('main[data-ll-hook="true"]')).toBeAttached();

    // Action: select the second block on the page.
    await sections.nth(1).click();

    // Post-check: the form shows it, to read; the page marks it as selected and offers no action on it.
    await expect(contents.openBlock).toHaveText('Card');
    await expect(contents.field('Heading')).toHaveValue('Second');
    await expect(contents.field('Heading')).toBeDisabled();
    await expect(sections.nth(1)).toHaveAttribute('data-ll-selected', 'true');
    await expect(contents.previewFrame.getByRole('toolbar', { name: 'Block actions' })).toHaveCount(0);
  });

  test('without an environment, a user who cannot open Settings is told whom to ask', async ({ api, space, createUser, signInAs }) => {
    const schema = await pageSchema(api, space);
    const doc = await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: schema.name });
    const page = await signInAs(await createUser({ role: 'editor' }));
    const contents = new ContentsPage(page);
    await contents.gotoDocument(space.id, doc.id);
    await contents.openVisualEditor();
    await expect(page.getByText('Ask a Space Admin to configure them in Settings.')).toBeVisible();
  });
});
