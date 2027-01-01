import { ADMIN } from '../tests/support/env.ts';
import type { Client } from './client.ts';
import { isBefore } from './versions.ts';

/** What the second half of the test needs to know about the data: what no list answers (passwords, tokens, secrets). */
export interface Filled {
  /** The space of every field kind, and the one of 10,000 translations. */
  spaces: { fields: string; translations: string };
  tokens: { public: string; preview: string; management: string };
  users: { email: string; password: string; session: string }[];
  webhookSecret: string;
  /** How many webhooks the publishing sends. */
  deliveries: number;
}

const PASSWORD = 'upgrade-user-password';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

interface Item {
  id: string;
  name: string;
  slug?: string;
  schema?: string;
  kind: string;
}

/**
 * Fills the old release as an installation in use: every field kind, blocks in blocks, files, published and draft
 * versions that differ, locales, users of every role, every token type, a signed webhook. Only through the App API, which every
 * release has; `version` tells what that release doesn't know yet.
 */
export async function fill(admin: Client, version: string, webhookUrl: string, newClient: () => Client): Promise<Filled> {
  if (!(await admin.signIn(ADMIN.email, ADMIN.initialPassword))) throw new Error('The seeded admin can not sign in');
  await admin.send('PUT', '/api/app/me/password', { currentPassword: ADMIN.initialPassword, newPassword: ADMIN.password });
  if (!(await admin.signIn(ADMIN.email, ADMIN.password))) throw new Error('The admin can not sign in with the new password');

  // The test templates: the most a space can hold, made by the old release itself.
  const [fields, translations] = await Promise.all([
    admin.send<{ id: string }>('POST', '/api/app/spaces', { name: 'Upgrade: all fields', template: 'contents_fields' }),
    admin.send<{ id: string }>('POST', '/api/app/spaces', { name: 'Upgrade: translations', template: 'translations_large' }),
  ]);
  const space = `/api/app/spaces/${fields.id}`;

  const webhook = await admin.send<{ id: string; secret: string }>('POST', `${space}/webhooks`, {
    name: 'Signed',
    url: webhookUrl,
    events: ['content.published', 'translation.published'],
    headers: { 'X-Upgrade': 'kept' },
    signed: true,
  });
  const disabled = await admin.send<{ id: string }>('POST', `${space}/webhooks`, {
    name: 'Off',
    url: webhookUrl,
    events: ['content.changed'],
  });
  await admin.send('PATCH', `${space}/webhooks/${disabled.id}/status`, { enabled: false });
  await admin.send('POST', `${space}/environments`, { name: 'Staging', url: 'https://staging.example.com/' });
  await admin.send('POST', `${space}/environments`, { name: 'Production', url: 'https://www.example.com/' });
  // The placeholders before 5.4.0.
  await admin.send('POST', `${space}/environments`, { name: 'Query', url: 'https://www.example.com/{fullSlug}?lang={locale}' });
  await admin.send('POST', `${space}/locales`, { localeId: 'ro' });

  // Files, one in folders.
  const folder = await admin.send<{ id: string }>('POST', `${space}/assets/folders`, { name: 'Photos' });
  const inner = await admin.send<{ id: string }>('POST', `${space}/assets/folders`, { name: '2026', parentId: folder.id });
  const pixel = await admin.upload<{ id: string }>(`${space}/assets/files`, 'pixel.png', 'image/png', PNG, inner.id);
  await admin.send('PATCH', `${space}/assets/${pixel.id}`, { name: 'Pixel', alt: 'One pixel' });

  // Published documents, then a draft that differs from what is published, one never published and one taken back.
  const contents = (await admin.all<Item>(`${space}/contents?deep=true`)).filter(it => it.kind === 'document');
  const schema = contents.find(it => it.name === 'Alpha')?.schema;
  const create = (name: string, slug: string) => admin.send<Item>('POST', `${space}/contents`, { kind: 'document', name, slug, schema });
  const save = (item: Item, title: string) =>
    admin.send('PUT', `${space}/contents/${item.id}/data`, {
      data: { _id: item.id, _schema: schema, title, title_i18n_de: `${title} (de)` },
      assets: [],
      links: [],
      references: [],
    });
  const changed = await create('Changed', 'changed');
  const withdrawn = await create('Withdrawn', 'withdrawn');
  const draft = await create('Draft', 'draft');
  await save(changed, 'As published');
  await save(withdrawn, 'Published once');
  await save(draft, 'Never published');
  const published = [...contents, changed, withdrawn];
  for (const item of published) await admin.send('POST', `${space}/contents/${item.id}/publish`);
  await save(changed, 'Changed since');
  await admin.send('POST', `${space}/contents/${withdrawn.id}/unpublish`);

  // Translations: published, then changed.
  const texts = [
    { key: 'home.title', locales: { en: 'Welcome, {name}', de: 'Willkommen, {name}' }, labels: ['home'], description: 'The headline' },
    { key: 'home.lead', locales: { en: 'Lead', fr: 'Chapeau' } },
    { key: 'emoji', locales: { en: '👋 “quotes” & <b>tags</b>', ro: 'Bună ziua' } },
  ];
  const [title] = await Promise.all(texts.map(it => admin.send<{ id: string }>('POST', `${space}/translations`, it)));
  await admin.send('POST', `${space}/translations/publish`);
  await admin.send('POST', `/api/app/spaces/${translations.id}/translations/publish`);
  await admin.send('PUT', `${space}/translations/${title.id}/locales/en`, { value: 'Hello, {name}' });

  // A task with its log and its file: 5.3.0 has none any more.
  if (isBefore(version, '5.3.0')) {
    const task = await admin.send<{ id: string }>('POST', `${space}/tasks`, { kind: 'translation_export' });
    let status = '';
    for (let i = 0; status !== 'finished'; i++) {
      if (i > 100 || status === 'error') throw new Error(`The export task is ${status}`);
      await new Promise(done => setTimeout(done, 100));
      status = (await admin.get<{ status: string }>(`${space}/tasks/${task.id}`)).status;
    }
  }

  const token = async (type: string, cacheTtl?: number) =>
    (await admin.send<{ token: string }>('POST', `${space}/tokens`, { name: `Upgrade ${type}`, type, cacheTtl })).token;
  const tokens = { public: await token('public', 600), preview: await token('preview'), management: await token('management') };

  // A user of every role the release has; one without a role, one disabled, one who never chose a password.
  const roles: (string | null)[] = ['admin', 'developer', 'editor', 'viewer', null];
  if (isBefore(version, '5.2.0')) roles.push('translator');
  else roles.push('space_admin');
  const users: Filled['users'] = [];
  const add = async (name: string, body: Record<string, unknown>) => {
    const email = `${name}@upgrade.localess.test`;
    const user = await admin.send<{ id: string }>('POST', '/api/app/users', {
      email,
      password: PASSWORD,
      displayName: `Upgrade ${name}`,
      passwordChangeRequired: false,
      ...body,
    });
    return { id: user.id, email };
  };
  const added = await Promise.all(roles.map(role => add(role ?? 'none', { role })));
  if (!isBefore(version, '5.2.0')) {
    // Roles in one space only.
    added.push(await add('member', { role: null, spaceMembers: [{ spaceId: fields.id, role: 'editor' }] }));
  }
  added.push(await add('invited', { role: 'viewer', passwordChangeRequired: true }));
  for (const { email } of added) {
    const client = newClient();
    if (!(await client.signIn(email, PASSWORD))) throw new Error(`${email} can not sign in`);
    users.push({ email, password: PASSWORD, session: client.session });
  }
  const off = await add('disabled', { role: 'editor' });
  await admin.send('PATCH', `/api/app/users/${off.id}/status`, { disabled: true });
  users.push({ email: off.email, password: PASSWORD, session: '' });

  return {
    spaces: { fields: fields.id, translations: translations.id },
    tokens,
    users,
    webhookSecret: webhook.secret,
    // One for each document, one for the translations.
    deliveries: published.length + 1,
  };
}
