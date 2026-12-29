import type { SpaceRole } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SessionService } from '../src/auth/services/session.service.js';
import { SESSION_COOKIE } from '../src/auth/utils/session-cookie.js';
import { spaces } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { EventStreamService } from '../src/modules/events/services/event-stream.service.js';
import { S1, S2 } from './ids.js';
import { api, createTestApp, createUser, insertSpace, TestApp, userWithAccess, XHR } from './test-app.js';

/** Reads SSE `change` events from a live stream until `count` arrived (or the timeout). */
async function readEvents(url: string, cookie: string, count: number, trigger: () => Promise<unknown>): Promise<unknown[]> {
  const controller = new AbortController();
  const response = await fetch(url, { headers: { cookie, accept: 'text/event-stream' }, signal: controller.signal });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: unknown[] = [];
  let buffer = '';
  const timeout = setTimeout(() => controller.abort(), 5000);
  await trigger();
  try {
    while (events.length < count) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (block.includes('event: change')) {
          events.push(
            JSON.parse(
              block
                .split('\n')
                .find(line => line.startsWith('data: '))!
                .slice(6),
            ),
          );
        }
      }
    }
  } catch {
    // aborted by timeout: return what arrived
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
  return events;
}

/** Whether the stream at `url` ends by itself within `withinMs` after `trigger` runs (`false`: still open, then closed here). */
async function streamEnds(url: string, cookie: string, trigger: () => Promise<unknown>, withinMs: number): Promise<boolean> {
  const controller = new AbortController();
  const response = await fetch(url, { headers: { cookie, accept: 'text/event-stream' }, signal: controller.signal });
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  const timeout = setTimeout(() => controller.abort(), withinMs);
  await trigger();
  try {
    for (;;) if ((await reader.read()).done) return true;
  } catch {
    return false; // aborted: still open
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

describe('app API: change events (SSE over LISTEN/NOTIFY)', () => {
  let t: TestApp;
  let origin: string;
  let cookie: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.app.listen(0, '127.0.0.1');
    origin = await t.app.getUrl();
    origin = origin.replace('[::1]', '127.0.0.1');
    cookie = await userWithAccess(t, 'admin@example.com', { role: 'admin' });
    await insertSpace(t.db, { id: S1, name: 'S', locales: [{ id: 'en', name: 'English' }], defaultLocale: { id: 'en', name: 'English' } });
  });

  afterAll(() => t?.close());

  it('requires a session with a role', async () => {
    expect((await fetch(`${origin}/api/app/events`)).status).toBe(401);
    expect((await fetch(`${origin}/api/app/spaces/${S1}/events`)).status).toBe(401);
  });

  it('answers 404 for a space that does not exist, or an id that is not a UUID', async () => {
    expect((await fetch(`${origin}/api/app/spaces/${S2}/events`, { headers: { cookie } })).status).toBe(404);
    expect((await fetch(`${origin}/api/app/spaces/not-a-uuid/events`, { headers: { cookie } })).status).toBe(404);
  });

  it("streams a space's committed changes and the space itself, not other spaces nor users", async () => {
    const client = api(t, cookie);
    const events = t.app.get(EventService);
    let page = '';
    const received = await readEvents(`${origin}/api/app/spaces/${S1}/events`, cookie, 2, async () => {
      await events.publish({ spaceId: S2, entity: 'contents', id: 'x', op: 'updated' });
      await events.publish({ spaceId: null, entity: 'spaces', id: S2, op: 'updated' });
      await events.publish({ spaceId: null, entity: 'users', id: 'someone', op: 'updated' });
      page = (await client.post(`/api/app/spaces/${S1}/schemas`, { name: 'page', type: 'root' })).json().id;
      await client.patch(`/api/app/spaces/${S1}`, { name: 'Renamed' });
    });
    expect(received).toEqual([
      { spaceId: S1, entity: 'schemas', id: page, op: 'created' },
      { spaceId: null, entity: 'spaces', id: S1, op: 'updated' },
    ]);
  });

  it('streams spaces and users globally, nothing inside a space', async () => {
    const events = t.app.get(EventService);
    const received = await readEvents(`${origin}/api/app/events`, cookie, 2, async () => {
      await events.publish({ spaceId: S1, entity: 'contents', id: 'c', op: 'updated' });
      await events.publish({ spaceId: S1, entity: 'tasks', id: 't', op: 'updated', kind: 'translation_import' });
      await events.publish({ spaceId: null, entity: 'spaces', id: S2, op: 'created' });
      await events.publish({ spaceId: null, entity: 'users', id: 'someone', op: 'updated' });
    });
    expect(received).toEqual([
      { spaceId: null, entity: 'spaces', id: S2, op: 'created' },
      { spaceId: null, entity: 'users', id: 'someone', op: 'updated' },
    ]);
  });

  it('sends a role only the events it may read', async () => {
    const reader = await userWithAccess(t, 'reader@example.com', { role: 'viewer' });
    const events = t.app.get(EventService);
    const received = await readEvents(`${origin}/api/app/spaces/${S1}/events`, reader, 3, async () => {
      await events.publish({ spaceId: S1, entity: 'tokens', id: 'tok', op: 'updated' });
      await events.publish({ spaceId: S1, entity: 'contents', id: 'c', op: 'updated' });
      await events.publish({ spaceId: S1, entity: 'translations', id: 'tr', op: 'updated' });
      await events.publish({ spaceId: null, entity: 'spaces', id: S1, op: 'updated' });
    });
    // A viewer reads contents and translations, not tokens.
    expect(received).toEqual([
      { spaceId: S1, entity: 'contents', id: 'c', op: 'updated' },
      { spaceId: S1, entity: 'translations', id: 'tr', op: 'updated' },
      { spaceId: null, entity: 'spaces', id: S1, op: 'updated' },
    ]);
  });

  let n = 0;
  /** A user of its own per test with a session (made directly: no sign-in counts toward the login limit). */
  async function listener(role: 'editor' | 'developer' | null = 'developer', spaceMembers: { spaceId: string; role: SpaceRole }[] = []) {
    const user = await createUser(t, { email: `listener-${++n}@example.com`, password: 'secret1', role, spaceMembers });
    const session = await t.app.get(SessionService).create(user.id);
    return { user, cookie: `${SESSION_COOKIE}=${session.token}` };
  }
  const admin = () => api(t, cookie);

  it('tells a member of one space nothing of another', async () => {
    await insertSpace(t.db, { id: S2, name: 'Other', locales: [{ id: 'en' }] });
    const { user, cookie: own } = await listener(null, [{ spaceId: S1, role: 'space_admin' }]);
    expect((await fetch(`${origin}/api/app/spaces/${S2}/events`, { headers: { cookie: own } })).status).toBe(404);
    const events = t.app.get(EventService);
    const publishAll = async () => {
      for (const spaceId of [S2, S1]) {
        await events.publish({ spaceId, entity: 'contents', id: 'c', op: 'updated' });
        await events.publish({ spaceId, entity: 'tokens', id: 't', op: 'updated' });
        await events.publish({ spaceId, entity: 'space_members', id: 'm', op: 'updated' });
        await events.publish({ spaceId: null, entity: 'spaces', id: spaceId, op: 'updated' });
      }
      await events.publish({ spaceId: null, entity: 'users', id: 'someone', op: 'updated' });
      await events.publish({ spaceId: null, entity: 'integrations', id: 'deepl', op: 'updated' });
    };
    expect(await readEvents(`${origin}/api/app/spaces/${S1}/events`, own, 4, publishAll)).toEqual([
      { spaceId: S1, entity: 'contents', id: 'c', op: 'updated' },
      { spaceId: S1, entity: 'tokens', id: 't', op: 'updated' },
      { spaceId: S1, entity: 'space_members', id: 'm', op: 'updated' },
      { spaceId: null, entity: 'spaces', id: S1, op: 'updated' },
    ]);
    expect(await readEvents(`${origin}/api/app/events`, own, 2, publishAll)).toEqual([
      { spaceId: null, entity: 'spaces', id: S1, op: 'updated' },
      { spaceId: null, entity: 'integrations', id: 'deepl', op: 'updated' },
    ]);
    expect(user.role).toBeNull();
    await t.db.delete(spaces).where(eq(spaces.id, S2));
  });

  it('lets a user without any role listen for access given to them: the stream ends, to be opened again', async () => {
    const { user, cookie: own } = await listener(null);
    const give = () => admin().post(`/api/app/spaces/${S1}/members`, { email: user.email, role: 'viewer' });
    expect(await streamEnds(`${origin}/api/app/events`, own, give, 3000)).toBe(true);
    expect((await api(t, own).get('/api/app/spaces/names')).json()).toMatchObject([{ id: S1, role: 'viewer' }]);
  });

  describe('ends a stream when the access it was opened with changes', () => {
    it('when the role in the space changes, or is taken away, on both streams', async () => {
      for (const url of [`${origin}/api/app/events`, `${origin}/api/app/spaces/${S1}/events`]) {
        const changed = await listener(null, [{ spaceId: S1, role: 'editor' }]);
        const member = `/api/app/spaces/${S1}/members/${changed.user.id}`;
        expect(await streamEnds(url, changed.cookie, () => admin().put(member, { role: 'viewer' }), 3000)).toBe(true);
        expect(await streamEnds(url, changed.cookie, () => admin().delete(member), 3000)).toBe(true);
      }
    });

    it('but keeps the stream of a space whose role stays the same: a lower role added there', async () => {
      const { user, cookie: own } = await listener('developer');
      const add = () => admin().post(`/api/app/spaces/${S1}/members`, { email: user.email, role: 'viewer' });
      expect(await streamEnds(`${origin}/api/app/spaces/${S1}/events`, own, add, 700)).toBe(false);
    });

    it('when the user is disabled', async () => {
      const { user, cookie: own } = await listener();
      const ends = streamEnds(
        `${origin}/api/app/spaces/${S1}/events`,
        own,
        () => admin().patch(`/api/app/users/${user.id}/status`, { disabled: true }),
        3000,
      );
      expect(await ends).toBe(true);
    });

    it('when the role changes, or is taken away', async () => {
      const demoted = await listener();
      expect(
        await streamEnds(
          `${origin}/api/app/events`,
          demoted.cookie,
          () => admin().patch(`/api/app/users/${demoted.user.id}`, { role: 'viewer' }),
          3000,
        ),
      ).toBe(true);
      const removed = await listener();
      expect(
        await streamEnds(
          `${origin}/api/app/spaces/${S1}/events`,
          removed.cookie,
          () => admin().patch(`/api/app/users/${removed.user.id}`, { role: null }),
          3000,
        ),
      ).toBe(true);
    });

    it('when the session ends (sign-out), at the next heartbeat', async () => {
      const streams = t.app.get(EventStreamService);
      const heartbeat = streams.heartbeatMs;
      streams.heartbeatMs = 200;
      try {
        const { cookie: own } = await listener();
        const signOut = () => t.request({ method: 'POST', url: '/api/auth/logout', headers: { ...XHR, cookie: own } });
        expect(await streamEnds(`${origin}/api/app/events`, own, signOut, 3000)).toBe(true);
      } finally {
        streams.heartbeatMs = heartbeat;
      }
    });

    it('but not for a change of another user, nor while the session is valid', async () => {
      const streams = t.app.get(EventStreamService);
      const heartbeat = streams.heartbeatMs;
      streams.heartbeatMs = 200;
      try {
        const { cookie: own } = await listener();
        const other = await listener('editor');
        const ends = streamEnds(
          `${origin}/api/app/events`,
          own,
          () => admin().patch(`/api/app/users/${other.user.id}`, { role: 'viewer' }),
          1500,
        );
        expect(await ends).toBe(false);
      } finally {
        streams.heartbeatMs = heartbeat;
      }
    });
  });

  it('does not publish events of a rolled-back transaction', async () => {
    const client = api(t, cookie);
    let after = '';
    const events = await readEvents(`${origin}/api/app/spaces/${S1}/events`, cookie, 1, async () => {
      // Duplicate name: the insert fails, the transaction (and its NOTIFY) rolls back.
      expect((await client.post(`/api/app/spaces/${S1}/schemas`, { name: 'page', type: 'root' })).statusCode).toBe(409);
      after = (await client.post(`/api/app/spaces/${S1}/schemas`, { name: 'after', type: 'node' })).json().id;
    });
    expect(events).toEqual([{ spaceId: S1, entity: 'schemas', id: after, op: 'created' }]);
  });

  it('rejects state changes without the CSRF header even with a valid session', async () => {
    const response = await fetch(`${origin}/api/app/spaces`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: '{"name":"x"}',
    });
    expect(response.status).toBe(403);
  });
});
