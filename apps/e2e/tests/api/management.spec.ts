import { expect, test, uniqueName } from '../support/fixtures';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

test.describe('Management API', () => {
  test('reads the space and creates translations with a management token @smoke', async ({ api, space, newClient }) => {
    const { token } = await api.createToken(space.id, { name: 'CI', type: 'management' });
    expect(token).toMatch(/^mgt_/);
    // No session cookie: the token alone authenticates.
    const client = await newClient(bearer(token));
    const base = `/api/management/v1/spaces/${space.id}`;

    const info = await client.get(base);
    expect(info.status()).toBe(200);
    expect(await info.json()).toMatchObject({ id: space.id, name: space.name });

    const create = await client.post(`${base}/translations/en/create`, {
      data: { values: { 'cli.pushed': 'From the CLI' } },
    });
    expect(create.status(), await create.text()).toBe(200);
    expect(await create.json()).toEqual({ message: '1 key created', keys: ['cli.pushed'], skipped: [] });

    const values = await client.get(`${base}/translations/en`);
    expect(await values.json()).toMatchObject({ 'cli.pushed': 'From the CLI' });
  });

  test('refuses a missing, public or foreign token', async ({ api, space, newClient, cleanup }) => {
    const pub = (await api.createToken(space.id, { name: 'Public', type: 'public' })).token;
    const otherName = uniqueName('E2E other');
    cleanup.space(otherName);
    const other = await api.createSpace(otherName);
    const foreign = (await api.createToken(other.id, { name: 'CI', type: 'management' })).token;
    const client = await newClient();
    const url = `/api/management/v1/spaces/${space.id}`;
    expect((await client.get(url)).status()).toBe(401);
    expect((await client.get(url, { headers: bearer(pub) })).status()).toBe(401);
    expect((await client.get(url, { headers: bearer(foreign) })).status()).toBe(401);
  });
});
