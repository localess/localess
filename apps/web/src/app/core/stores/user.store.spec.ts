import { firstValueFrom, Subject } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ChangeEvent, ChangeEventsService, RESYNC_EVENT } from '@core/api/change-events.service';
import { User } from '@localess/shared';
import { vi } from 'vitest';

import { sessionRetryDelay, UserStore } from './user.store';

const user: User = {
  id: 'u1',
  email: 'ada@example.com',
  emailVerified: true,
  displayName: 'Ada Lovelace',
  disabled: false,
  role: 'editor',
  hasPassword: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('UserStore', () => {
  let http: HttpTestingController;
  /** The global change stream. */
  let events: Subject<ChangeEvent>;

  function setup() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ChangeEventsService, useValue: { changes: () => events } }],
    });
    events = new Subject<ChangeEvent>();
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(UserStore);
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => http.verify());

  it('loads the session user with role and how they sign in', () => {
    const store = setup();
    expect(store.loaded()).toBe(false);
    http.expectOne('/api/auth/me').flush({ user });
    expect(store.loaded()).toBe(true);
    expect(store.isAuthenticated()).toBe(true);
    expect(store.initials()).toBe('AL');
    expect(store.role()).toBe('editor');
    expect(store.isRoleAdmin()).toBe(false);
    expect(store.hasPassword()).toBe(true);
    expect(JSON.parse(localStorage.getItem('LL-USER-STATE')!)).toEqual({ isAuthenticated: true });
  });

  it('treats a 401 as signed out', () => {
    localStorage.setItem('LL-USER-STATE', JSON.stringify({ isAuthenticated: true }));
    const store = setup();
    expect(store.isAuthenticated()).toBe(true);
    http.expectOne('/api/auth/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(store.isAuthenticated()).toBe(false);
    expect(store.loaded()).toBe(true);
    expect(JSON.parse(localStorage.getItem('LL-USER-STATE')!)).toEqual({ isAuthenticated: false });
  });

  describe('when the server is restarting or out of reach', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('retries a 503 and no answer at all, then signs in without passing through "signed out"', async () => {
      localStorage.setItem('LL-USER-STATE', JSON.stringify({ isAuthenticated: true }));
      const store = setup();

      http.expectOne('/api/auth/me').flush({}, { status: 503, statusText: 'Service Unavailable' });
      expect(store.unreachable()).toBe(true);
      // Still undecided: the guards wait, the stored flag is kept.
      expect(store.loaded()).toBe(false);
      expect(store.isAuthenticated()).toBe(true);
      expect(JSON.parse(localStorage.getItem('LL-USER-STATE')!)).toEqual({ isAuthenticated: true });

      await vi.advanceTimersByTimeAsync(1000);
      http.expectOne('/api/auth/me').error(new ProgressEvent('error'));
      expect(store.loaded()).toBe(false);

      await vi.advanceTimersByTimeAsync(2000);
      http.expectOne('/api/auth/me').flush({ user });
      expect(store.loaded()).toBe(true);
      expect(store.isAuthenticated()).toBe(true);
      expect(store.unreachable()).toBe(false);
      expect(store.role()).toBe('editor');
    });

    it('does not send the next attempt before its delay', async () => {
      const store = setup();
      http.expectOne('/api/auth/me').flush({}, { status: 502, statusText: 'Bad Gateway' });
      await vi.advanceTimersByTimeAsync(999);
      http.expectNone('/api/auth/me');
      await vi.advanceTimersByTimeAsync(1);
      http.expectOne('/api/auth/me').flush({}, { status: 401, statusText: 'Unauthorized' });
      // A 401 after a restart is an answer: signed out, no more attempts.
      expect(store.loaded()).toBe(true);
      expect(store.isAuthenticated()).toBe(false);
      await vi.advanceTimersByTimeAsync(60_000);
      http.expectNone('/api/auth/me');
    });

    it('waits 1 s, 2 s, 4 s, then 10 s between attempts', () => {
      expect([1, 2, 3, 4, 5, 20].map(sessionRetryDelay)).toEqual([1000, 2000, 4000, 10_000, 10_000, 10_000]);
    });
  });

  it('activeUserId names the user only once they may use the app', () => {
    const store = setup();
    expect(store.activeUserId()).toBeUndefined();
    http.expectOne('/api/auth/me').flush({ user: { ...user, passwordChangeRequired: true } });
    expect(store.activeUserId()).toBeUndefined();
    store.signedIn(user);
    expect(store.activeUserId()).toBe('u1');
    store.signedOut();
    expect(store.activeUserId()).toBeUndefined();
  });

  describe("a change of the user's account while the app is open", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    async function signedInStore() {
      const store = setup();
      http.expectOne('/api/auth/me').flush({ user });
      TestBed.tick();
      return store;
    }

    it('reads the session again: a new role applies without a reload', async () => {
      const store = await signedInStore();

      events.next({ spaceId: null, entity: 'users', id: 'u1', op: 'updated' });
      await vi.advanceTimersByTimeAsync(100);
      http.expectOne('/api/auth/me').flush({ user: { ...user, role: 'developer' } });
      expect(store.role()).toBe('developer');

      // The role ended the stream; after the reconnect anything may have changed.
      events.next(RESYNC_EVENT);
      await vi.advanceTimersByTimeAsync(100);
      http.expectOne('/api/auth/me').flush({ user: { ...user, role: undefined } });
      expect(store.role()).toBeUndefined();
    });

    it("ignores other users' and spaces' events", async () => {
      await signedInStore();
      events.next({ spaceId: null, entity: 'users', id: 'u2', op: 'updated' });
      events.next({ spaceId: null, entity: 'spaces', id: 's1', op: 'updated' });
      await vi.advanceTimersByTimeAsync(100);
      http.expectNone('/api/auth/me');
    });

    it('goes on with what it knows while the server does not answer, without the "unavailable" screen', async () => {
      const store = await signedInStore();
      events.next(RESYNC_EVENT);
      await vi.advanceTimersByTimeAsync(100);
      http.expectOne('/api/auth/me').flush({}, { status: 503, statusText: 'Service Unavailable' });
      expect(store.unreachable()).toBe(false);
      expect(store.role()).toBe('editor');
      await vi.advanceTimersByTimeAsync(1000);
      http.expectOne('/api/auth/me').flush({ user });
    });

    it('stops listening on sign-out', async () => {
      const store = await signedInStore();
      expect(events.observed).toBe(true);
      store.signedOut();
      TestBed.tick();
      expect(events.observed).toBe(false);
    });
  });

  it('signs out on an answer about the request, such as 400, without retrying', () => {
    const store = setup();
    http.expectOne('/api/auth/me').flush({}, { status: 400, statusText: 'Bad Request' });
    expect(store.loaded()).toBe(true);
    expect(store.isAuthenticated()).toBe(false);
    expect(store.unreachable()).toBe(false);
  });

  it('signedOut() clears identity and access', () => {
    const store = setup();
    http.expectOne('/api/auth/me').flush({ user });
    store.signedOut();
    expect(store.isAuthenticated()).toBe(false);
    expect(store.role()).toBeUndefined();
  });

  it('stays loaded and signed out after signedOut(), so the login page (guestGuard) lets the user in', async () => {
    const store = setup();
    http.expectOne('/api/auth/me').flush({ user });
    store.signedOut();
    expect(store.loaded()).toBe(true);
    expect(store.isAuthenticated()).toBe(false);
    expect(await firstValueFrom(store.loaded$)).toBe(true);
  });
});
