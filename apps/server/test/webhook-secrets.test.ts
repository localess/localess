import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebhookErrorType, WebhookEvent, WebhookStatus } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { Webhook } from 'standardwebhooks';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { webhookLogs, webhooks } from '../src/infra/database/schema.js';
import { createSecretBox, SECRET_BOX, type SecretBox } from '../src/infra/secrets/secret-box.js';
import { WebhookDispatcher } from '../src/shared/services/webhook-dispatcher.service.js';
import { sealWebhookHeaders } from '../src/shared/utils/webhook-secrets.js';
import { fakeServer } from './fake-server.js';
import { S1 } from './ids.js';
import { api, createTestApp, insertSpace, type TestApp, userWithAccess } from './test-app.js';

const SPACE = { id: S1, name: 'S', locales: [{ id: 'en', name: 'English' }] };
const BASE = `/api/app/spaces/${S1}/webhooks`;

describe('webhook secrets and header values, stored sealed', () => {
  let t: TestApp;
  let manager: ReturnType<typeof api>;
  let receiver: Awaited<ReturnType<typeof fakeServer>>;

  beforeAll(async () => {
    receiver = await fakeServer(() => ({ status: 200, body: 'ok' }));
    t = await createTestApp({ LOCALESS_WEBHOOK_ALLOW_INTERNAL: 'true' });
    await insertSpace(t.db, SPACE);
    manager = api(t, await userWithAccess(t, 'manager@example.com', { role: 'space_admin' }));
  });

  afterAll(async () => {
    await t?.close();
    await receiver?.close();
  });

  beforeEach(async () => {
    await t.db.delete(webhooks);
    receiver.requests.length = 0;
  });

  const create = async (body: Record<string, unknown> = {}) => {
    const created = await manager.post(BASE, { name: 'Site', url: `${receiver.url}/hook`, events: ['translation.changed'], ...body });
    expect(created.statusCode).toBe(201);
    return created.json<{ id: string; secret?: string }>();
  };
  const stored = async (id: string) => (await t.db.select().from(webhooks).where(eq(webhooks.id, id)))[0];
  const deliver = async () => {
    t.app.get(WebhookDispatcher).dispatch(S1, WebhookEvent.TRANSLATION_CHANGED);
    await t.app.get(WebhookDispatcher).whenIdle();
  };
  const logsOf = (id: string) => t.db.select().from(webhookLogs).where(eq(webhookLogs.webhookId, id));

  it('stores the secret and header values sealed, header names as they are, and delivers with them', async () => {
    const hook = await create({ signed: true, headers: { Authorization: 'Bearer t0k3n', 'X-Site': 'a' } });
    const row = await stored(hook.id);
    expect(row.secret).toMatch(/^v1\./);
    expect(row.secret).not.toContain(hook.secret!.slice('whsec_'.length));
    expect(Object.keys(row.headers!).sort()).toEqual(['Authorization', 'X-Site']);
    expect(JSON.stringify(row.headers)).not.toContain('t0k3n');

    await deliver();
    const [delivery] = receiver.requests;
    expect(delivery.headers['authorization']).toBe('Bearer t0k3n');
    expect(delivery.headers['x-site']).toBe('a');
    expect(new Webhook(hook.secret!).verify(delivery.body, delivery.headers as Record<string, string>)).toMatchObject({
      event: 'translation.changed',
    });
  });

  it('keeps a header value through an update, also when the name changes case, and seals a new one', async () => {
    const hook = await create({ headers: { Authorization: 'Bearer t0k3n' } });
    const body = { name: 'Site', url: `${receiver.url}/hook`, events: ['translation.changed'] };
    expect((await manager.put(`${BASE}/${hook.id}`, { ...body, headers: { authorization: null, 'X-New': 'n3w' } })).statusCode).toBe(200);
    expect(JSON.stringify((await stored(hook.id)).headers)).not.toContain('n3w');
    await deliver();
    expect(receiver.requests[0].headers).toMatchObject({ authorization: 'Bearer t0k3n', 'x-new': 'n3w' });
  });

  it('a new secret is stored sealed and signs the next delivery', async () => {
    const hook = await create();
    const renewed = (await manager.post(`${BASE}/${hook.id.toUpperCase()}/secret`)).json<{ secret: string }>();
    expect((await stored(hook.id)).secret).toMatch(/^v1\./);
    await deliver();
    // Sealed with the stored id, though the path gave it in upper case.
    expect(
      new Webhook(renewed.secret).verify(receiver.requests[0].body, receiver.requests[0].headers as Record<string, string>),
    ).toBeTruthy();
  });

  it("sends nothing and logs SECRET when this server can't open a value (another key)", async () => {
    const hook = await create({ signed: true });
    const other = await createSecretBox({ secretKey: 'another-secret-key-another-secret-key', dataDir: '/nonexistent' });
    await t.db
      .update(webhooks)
      .set({ secret: other.seal('whsec_x', `webhook:${hook.id}:secret`) })
      .where(eq(webhooks.id, hook.id));
    await deliver();
    expect(receiver.requests).toEqual([]);
    expect(await logsOf(hook.id)).toEqual([
      expect.objectContaining({
        status: WebhookStatus.FAILURE,
        errorType: WebhookErrorType.SECRET,
        errorMessage: expect.stringMatching(/can't be decrypted on this server.*create a new secret, or enter the headers again/),
        statusCode: null,
      }),
    ]);
  });

  it("a value copied from another webhook doesn't open: it is bound to its webhook and header", async () => {
    const box = t.app.get<SecretBox>(SECRET_BOX);
    const first = await create({ headers: { Authorization: 'Bearer first' } });
    const second = await create({ name: 'Second', headers: { Authorization: 'Bearer second' } });
    await t.db
      .update(webhooks)
      .set({ headers: (await stored(first.id)).headers })
      .where(eq(webhooks.id, second.id));
    // Another header of the same webhook neither.
    const swapped = sealWebhookHeaders(box, first.id, { 'X-Other': 'Bearer first' });
    await t.db
      .update(webhooks)
      .set({ headers: { Authorization: swapped['X-Other'] } })
      .where(eq(webhooks.id, first.id));
    await deliver();
    expect(receiver.requests).toEqual([]);
    for (const id of [first.id, second.id]) expect((await logsOf(id))[0].errorType).toBe(WebhookErrorType.SECRET);
  });
});

describe('webhook secrets without a secret key on the server', () => {
  let t: TestApp;
  let dataDir: string;
  let manager: ReturnType<typeof api>;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'localess-no-key-'));
    await chmod(dataDir, 0o500);
    t = await createTestApp({ LOCALESS_SECRET_KEY: '', LOCALESS_DATA_DIR: dataDir });
    await insertSpace(t.db, SPACE);
    manager = api(t, await userWithAccess(t, 'manager@example.com', { role: 'space_admin' }));
  });

  afterAll(async () => {
    await t?.close();
    await chmod(dataDir, 0o700).catch(() => undefined);
    await rm(dataDir, { recursive: true, force: true });
  });

  it('refuses a secret or header value with 503 and the reason; a webhook without them works', async () => {
    expect(t.app.get<SecretBox>(SECRET_BOX).available).toBe(false);
    const body = { name: 'Site', url: 'https://example.com/hook', events: ['translation.changed'] };
    for (const extra of [{ signed: true }, { headers: { Authorization: 'Bearer x' } }]) {
      const refused = await manager.post(BASE, { ...body, ...extra });
      expect(refused.statusCode).toBe(503);
      expect(refused.json().message).toMatch(/LOCALESS_SECRET_KEY/);
    }
    const plain = await manager.post(BASE, body);
    expect(plain.statusCode).toBe(201);
    const id = plain.json().id as string;
    expect((await manager.post(`${BASE}/${id}/secret`)).statusCode).toBe(503);
    expect((await manager.put(`${BASE}/${id}`, { ...body, headers: { 'X-A': 'a' } })).statusCode).toBe(503);
    expect((await manager.put(`${BASE}/${id}`, { ...body, name: 'Renamed' })).statusCode).toBe(200);
    expect(await t.db.select({ secret: webhooks.secret, headers: webhooks.headers }).from(webhooks)).toEqual([
      { secret: null, headers: null },
    ]);
  });
});
