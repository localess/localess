import { firstValueFrom } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { User } from '@localess/shared';
import { vi } from 'vitest';

import { sessionRetryDelay, UserStore } from './user.store';

const user: User = {
  id: 'u1',
  email: 'ada@example.com',
  emailVerified: true,
  displayName: 'Ada Lovelace',
  disabled: false,
  role: 'EDITOR',
  hasPassword: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('UserStore', () => {
  let http: HttpTestingController;

  function setup() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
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
    expect(store.role()).toBe('EDITOR');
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
      expect(store.role()).toBe('EDITOR');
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
