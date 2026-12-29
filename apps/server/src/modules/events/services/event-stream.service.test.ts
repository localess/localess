import { Subject } from 'rxjs';
import { describe, expect, it } from 'vitest';

import type { SessionService } from '../../../auth/services/session.service.js';
import type { SpaceAccessService } from '../../../auth/services/space-access.service.js';
import type { ChangeEvent, EventService } from '../../../infra/events/event.service.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { EventStreamService } from './event-stream.service.js';

const USER_ID = '00000000-0000-7000-8000-0000000000aa';
const user = (role: UserEntity['role']) => ({ id: USER_ID, role }) as UserEntity;

/** A session lookup that answers each call only when the test says so, in any order. */
function pendingLookups() {
  const calls: { resolve: (user: UserEntity | undefined) => void }[] = [];
  const findUser = () => new Promise<UserEntity | undefined>(resolve => calls.push({ resolve }));
  return { calls, sessionService: { findUser } as unknown as SessionService };
}

/** Space roles as a test says: `roles` is read on every call. */
const access = (roles: Record<string, string> = {}) =>
  ({ findSpaceRoles: async () => new Map(Object.entries(roles)) }) as unknown as SpaceAccessService;

const settle = () => new Promise(resolve => setImmediate(resolve));

describe('EventStreamService', () => {
  it('ends the stream on a role change that arrives while an earlier session check is still running', async () => {
    const events = new Subject<ChangeEvent>();
    const { calls, sessionService } = pendingLookups();
    const streams = new EventStreamService({ stream: () => events } as unknown as EventService, sessionService, access());
    streams.heartbeatMs = 60_000;
    let ended = false;
    const subscription = (await streams.findGlobal(user('developer'), 'session')).subscribe({ complete: () => (ended = true) });

    // A check starts (an event about the user), and reads the session before the role change is committed.
    events.next({ spaceId: null, entity: 'users', id: USER_ID, op: 'updated' });
    // The role change's own event arrives while that check is still running: it must start a check of its own.
    events.next({ spaceId: null, entity: 'users', id: USER_ID, op: 'updated' });
    expect(calls).toHaveLength(2);

    calls[1].resolve(user('viewer'));
    // The first check answers last, with the role as it was: too late to count.
    calls[0].resolve(user('developer'));
    await settle();

    expect(ended).toBe(true);
    subscription.unsubscribe();
  });

  it('ends the stream when the events end (the server shuts down), whatever the heartbeat does', async () => {
    const events = new Subject<ChangeEvent>();
    const streams = new EventStreamService({ stream: () => events } as unknown as EventService, pendingLookups().sessionService, access());
    let ended = false;
    (await streams.findGlobal(user('developer'), 'session')).subscribe({ complete: () => (ended = true) });
    expect(ended).toBe(false);
    events.complete();
    expect(ended).toBe(true);
  });

  it('keeps the stream while every check finds the role it was opened with', async () => {
    const events = new Subject<ChangeEvent>();
    const { calls, sessionService } = pendingLookups();
    const streams = new EventStreamService({ stream: () => events } as unknown as EventService, sessionService, access());
    streams.heartbeatMs = 60_000;
    let ended = false;
    const subscription = (await streams.findGlobal(user('developer'), 'session')).subscribe({ complete: () => (ended = true) });

    events.next({ spaceId: null, entity: 'users', id: USER_ID, op: 'updated' });
    events.next({ spaceId: null, entity: 'users', id: USER_ID, op: 'updated' });
    for (const call of calls) call.resolve(user('developer'));
    await settle();

    expect(ended).toBe(false);
    subscription.unsubscribe();
  });

  it('ends the global stream when a role in a space is given, changed or taken away', async () => {
    for (const change of [{ a: 'viewer', b: 'viewer' }, { a: 'editor' }, {}] as Record<string, string>[]) {
      const events = new Subject<ChangeEvent>();
      const { calls, sessionService } = pendingLookups();
      const roles: Record<string, string> = { a: 'viewer' };
      const streams = new EventStreamService({ stream: () => events } as unknown as EventService, sessionService, access(roles));
      let ended = false;
      const subscription = (await streams.findGlobal(user(null), 'session')).subscribe({ complete: () => (ended = true) });

      events.next({ spaceId: null, entity: 'users', id: USER_ID, op: 'updated' });
      calls[0].resolve(user(null));
      await settle();
      expect(ended).toBe(false);

      delete roles['a'];
      Object.assign(roles, change);
      events.next({ spaceId: null, entity: 'users', id: USER_ID, op: 'updated' });
      calls[1].resolve(user(null));
      await settle();
      expect(ended).toBe(true);
      subscription.unsubscribe();
    }
  });
});
