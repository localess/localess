import type { Client } from './client.ts';
import type { Filled } from './fill.ts';

interface Entity {
  id: string;
  name: string;
  kind?: string;
  key?: string;
  email?: string;
}

const byId = <T extends { id: string }>(items: T[]): Record<string, T> => Object.fromEntries(items.map(it => [it.id, it]));

/**
 * Everything a user, a website or the CLI gets from the server about the data, by name: read once from the old version
 * and once from the new one, then compared. Only routes every release has.
 */
export async function record(admin: Client, filled: Filled, newClient: () => Client): Promise<Record<string, unknown>> {
  const { fields, translations } = filled.spaces;
  const space = `/api/app/spaces/${fields}`;
  const [contents, assets] = await Promise.all([
    admin.all<Entity>(`${space}/contents?deep=true`),
    admin.all<Entity>(`${space}/assets?deep=true`),
  ]);
  const documents = contents.filter(it => it.kind === 'document');
  const schemas = await admin.get<Entity[]>(`${space}/schemas`);
  const webhooks = await admin.all<Entity>(`${space}/webhooks`);
  const read = async (items: Entity[], path: string) =>
    Object.fromEntries(await Promise.all(items.map(async it => [it.name, await admin.get(`${path}/${it.id}`)] as const)));

  // The App API: what the editors see.
  const app = {
    spaces: byId((await admin.all<Entity>('/api/app/spaces')).filter(it => [fields, translations].includes(it.id))),
    space: await admin.get(space),
    locales: await admin.all(`${space}/locales`),
    environments: await admin.all(`${space}/environments`),
    schemas: await read(schemas, `${space}/schemas`),
    contents: byId(contents),
    documents: await read(documents, `${space}/contents`),
    assets: byId(assets),
    translations: byId(await admin.all<Entity>(`${space}/translations`)),
    translationsLarge: await count(admin, `/api/app/spaces/${translations}/translations`),
    tokens: byId(await admin.all<Entity>(`${space}/tokens`)),
    webhooks: byId(webhooks),
    webhookLogs: Object.fromEntries(
      await Promise.all(webhooks.map(async it => [it.name, await admin.all(`${space}/webhooks/${it.id}/logs`)] as const)),
    ),
    users: Object.fromEntries((await admin.all<Entity>('/api/app/users')).map(it => [it.email, it])),
  };

  // The public APIs: what websites and the CLI get.
  const cdn = `/api/cdn/v1/spaces/${fields}`;
  const management = `/api/management/v1/spaces/${fields}`;
  /** Every address, by what it is: the names tell what differs, ids and tokens don't. */
  const paths: Record<string, string> = {};
  for (const [version, token, query] of [
    ['published', filled.tokens.public, ''],
    ['draft', filled.tokens.preview, '&version=draft'],
    // Drafts need a preview token.
    ['draft with a public token', filled.tokens.public, '&version=draft'],
  ]) {
    paths[`${version}/links`] = `${cdn}/links?token=${token}${query}`;
    for (const locale of ['en', 'de', 'fr', 'ro']) {
      paths[`${version}/${locale}/translations`] = `${cdn}/translations/${locale}?token=${token}${query}`;
      for (const { id, name } of documents) {
        paths[`${version}/${locale}/${name}`] =
          `${cdn}/contents/${id}?token=${token}${query}&locale=${locale}&resolveReference&resolveLink&resolveAsset`;
      }
    }
  }
  for (const { id, name, kind } of assets) {
    if (kind === 'folder') continue;
    paths[`file/${name}/original`] = `${cdn}/assets/${id}/original`;
    paths[`file/${name}/download`] = `${cdn}/assets/${id}/download`;
  }
  const answers = async (all: Record<string, string>, bearer?: string) =>
    Object.fromEntries(
      await Promise.all(Object.entries(all).map(async ([name, path]) => [name, await admin.answer(path, bearer)] as const)),
    );

  // Who can sign in, and what they may do then; with the session they had, and with their password.
  const users: Record<string, unknown> = {};
  for (const { email, password, session } of filled.users) {
    const client = newClient();
    users[email] = {
      session: session ? await access(client.withSession(session), space) : 'none',
      password: (await client.signIn(email, password)) ? await access(client, space) : 'refused',
    };
  }

  return {
    app,
    cdn: await answers(paths),
    management: await answers(
      {
        space: management,
        schemas: `${management}/schemas`,
        'open-api': `${management}/open-api`,
        keys: `${management}/translations/keys`,
        en: `${management}/translations/en`,
        de: `${management}/translations/de`,
      },
      filled.tokens.management,
    ),
    users,
  };
}

async function count(admin: Client, path: string): Promise<number> {
  return (await admin.get<{ total: number }>(`${path}?size=1`)).total;
}

/** The status of one route per role list (`packages/shared/src/roles.ts`), and who the server says it is. */
async function access(client: Client, space: string) {
  const me = await client.status('/api/auth/me');
  return {
    me,
    role: me === 200 ? ((await client.get<{ user: { role?: string } }>('/api/auth/me')).user.role ?? null) : undefined,
    contents: await client.status(`${space}/contents`),
    schemas: await client.status(`${space}/schemas`),
    tokens: await client.status(`${space}/tokens`),
    users: await client.status('/api/app/users'),
  };
}
