import { WebhookEvent, type WebhookLog } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { Webhook } from 'standardwebhooks';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { webhookLogs, webhooks } from '../src/infra/database/schema.js';
import { WebhookDispatcher } from '../src/shared/services/webhook-dispatcher.service.js';
import { fakeServer } from './fake-server.js';
import { S1, S2 } from './ids.js';
import { api, createTestApp, insertSpace, type TestApp, userWithAccess } from './test-app.js';

const BASE = `/api/app/spaces/${S1}/webhooks`;
const DATA = { id: newUuid(), fullSlug: 'en/new', previousFullSlug: 'en/old' };

describe('app API: a webhook event sent again from its log', () => {
  let t: TestApp;
  let manager: ReturnType<typeof api>;
  let receiver: Awaited<ReturnType<typeof fakeServer>>;
  let status: number;
  /** What happens while the receiver has the event and has not answered yet. */
  let meanwhile: (() => Promise<unknown>) | undefined;
  let hook: { id: string; secret: string };

  beforeAll(async () => {
    receiver = await fakeServer(async () => {
      await meanwhile?.();
      return { status, body: 'ok' };
    });
    t = await createTestApp({ LOCALESS_WEBHOOK_ALLOW_INTERNAL: 'true' });
    for (const id of [S1, S2]) await insertSpace(t.db, { id, name: 'S', locales: [{ id: 'en', name: 'English' }] });
    manager = api(t, await userWithAccess(t, 'manager@example.com', { role: 'space_admin' }));
  });

  afterAll(async () => {
    await t?.close();
    await receiver?.close();
  });

  beforeEach(async () => {
    await t.db.delete(webhooks);
    receiver.requests.length = 0;
    status = 503;
    meanwhile = undefined;
    hook = (await manager.post(BASE, { name: 'Site', url: `${receiver.url}/hook`, events: ['content.changed'], signed: true })).json();
    t.app.get(WebhookDispatcher).dispatch(S1, WebhookEvent.CONTENT_CHANGED, DATA);
    await t.app.get(WebhookDispatcher).whenIdle();
  });

  const logs = async () => (await manager.get(`${BASE}/${hook.id}/logs`)).json<{ items: WebhookLog[] }>().items;
  const resend = (logId: string, webhookId = hook.id, space = S1) =>
    manager.post(`/api/app/spaces/${space}/webhooks/${webhookId}/logs/${logId}/resend`);

  it('sends the same event with the same webhook-id, signed anew, and answers the new log', async () => {
    const [failed] = await logs();
    expect(failed).toMatchObject({ status: 'failure', statusCode: 503 });
    status = 200;

    const response = await resend(failed.id);

    expect(response.statusCode, response.body).toBe(201);
    const sent = response.json<WebhookLog>();
    expect(sent).toMatchObject({ status: 'success', statusCode: 200, event: 'content.changed', data: DATA, deliveryId: failed.deliveryId });
    expect(await logs()).toEqual([sent, failed]);

    const [first, second] = receiver.requests;
    expect(receiver.requests).toHaveLength(2);
    expect(second.headers['webhook-id']).toBe(first.headers['webhook-id']);
    const [before, after] = [first, second].map(
      it => new Webhook(hook.secret).verify(it.body, it.headers as Record<string, string>) as { timestamp: string },
    );
    // The event's own time, which only its log remembers: a receiver sees when it happened, not when it was sent again.
    expect(after).toEqual({ ...before, timestamp: expect.any(String) });
    expect(Math.abs(Date.parse(after.timestamp) - Date.parse(before.timestamp))).toBeLessThan(1000);
  });

  it('keeps the time of the first sending, also when a repeat is sent again', async () => {
    const [failed] = await logs();
    const occurred = Date.now() - 60 * 60 * 1000;
    await t.db
      .update(webhookLogs)
      .set({ createdAt: new Date(occurred), duration: 0 })
      .where(eq(webhookLogs.id, failed.id));
    const again = (await resend(failed.id)).json<WebhookLog>();
    await resend(again.id);
    expect(receiver.requests.slice(1).map(it => Date.parse(JSON.parse(it.body).timestamp))).toEqual([occurred, occurred]);
  });

  it('goes to the webhook as it is now, disabled or not, and logs a failure as one', async () => {
    const [failed] = await logs();
    await manager.put(`${BASE}/${hook.id}`, { name: 'Site', url: `${receiver.url}/fixed`, events: ['content.published'] });
    await manager.patch(`${BASE}/${hook.id}/status`, { enabled: false });

    const response = await resend(failed.id);

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ status: 'failure', errorType: 'http', statusCode: 503, url: `${receiver.url}/fixed` });
    expect(receiver.requests.map(it => it.url)).toEqual(['/hook', '/fixed']);
  });

  it('is a 404 when the webhook is deleted while its receiver answers', async () => {
    const [failed] = await logs();
    meanwhile = () => manager.delete(`${BASE}/${hook.id}`);

    const response = await resend(failed.id);

    expect(receiver.requests).toHaveLength(2);
    expect(response.statusCode, response.body).toBe(404);
    expect(response.json().message).toBe('Webhook not found');
  });

  it('is a 404 for a log, webhook or space that is not there or not its own, a 403 below space admin; nothing is sent', async () => {
    const [failed] = await logs();
    const other = (await manager.post(BASE, { name: 'Other', url: `${receiver.url}/other`, events: ['content.changed'] })).json<{
      id: string;
    }>();
    for (const [response, message] of [
      [await resend(newUuid()), 'Webhook log not found'],
      [await resend(failed.id, other.id), 'Webhook log not found'],
      [await resend(failed.id, newUuid()), 'Webhook not found'],
      [await resend(failed.id, hook.id, S2), 'Webhook not found'],
      [await resend(failed.id, hook.id, newUuid()), 'Space not found'],
    ] as const) {
      expect(response.statusCode).toBe(404);
      expect(response.json().message).toBe(message);
    }
    expect((await resend('not-a-uuid')).statusCode).toBe(404);
    const developer = api(t, await userWithAccess(t, 'dev@example.com', { role: 'developer' }));
    expect((await developer.post(`${BASE}/${hook.id}/logs/${failed.id}/resend`)).statusCode).toBe(403);
    expect(receiver.requests).toHaveLength(1);
  });
});
