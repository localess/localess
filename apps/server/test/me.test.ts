import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SessionService } from '../src/auth/services/session.service.js';
import { SESSION_COOKIE } from '../src/auth/utils/session-cookie.js';
import { sessions } from '../src/infra/database/schema.js';
import { MailService } from '../src/shared/services/mail.service.js';
import { createTestApp, createUser, login, TestApp, XHR } from './test-app.js';

describe('own profile', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await createUser(t, { email: 'me@example.com', password: 'old-pass', role: 'VIEWER' });
    await createUser(t, { email: 'taken@example.com', password: 'whatever', role: 'VIEWER' });
  });

  afterAll(() => t?.close());

  const call = (cookie: string, method: 'GET' | 'PATCH' | 'PUT', url: string, payload?: object) =>
    t.request({ method, url, headers: { ...XHR, cookie }, ...(payload ? { payload } : {}) });

  it('updates display name and photo', async () => {
    const cookie = await login(t, 'me@example.com', 'old-pass');
    const response = await call(cookie, 'PATCH', '/api/app/me', { displayName: 'Me Myself', photoUrl: 'https://example.com/me.png' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ displayName: 'Me Myself', photoUrl: 'https://example.com/me.png' });
    const cleared = await call(cookie, 'PATCH', '/api/app/me', { photoUrl: '' });
    expect(cleared.json()).not.toHaveProperty('photoUrl');
    expect(cleared.json().displayName).toBe('Me Myself');
  });

  it('changes the password only with the current one, and signs out other sessions', async () => {
    const current = await login(t, 'me@example.com', 'old-pass');
    const other = await login(t, 'me@example.com', 'old-pass');

    expect((await call(current, 'PUT', '/api/app/me/password', { currentPassword: 'wrong', newPassword: 'new-pass' })).statusCode).toBe(
      403,
    );
    expect((await call(current, 'PUT', '/api/app/me/password', { currentPassword: 'old-pass', newPassword: 'new' })).statusCode).toBe(400);
    expect((await call(current, 'PUT', '/api/app/me/password', { currentPassword: 'old-pass', newPassword: 'new-pass' })).statusCode).toBe(
      204,
    );

    expect((await call(current, 'GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call(other, 'GET', '/api/auth/me')).statusCode).toBe(401);
    // One way to read the signed-in user: `/api/app/me` has the profile writes only.
    expect((await call(current, 'GET', '/api/app/me')).statusCode).toBe(404);
    await expect(login(t, 'me@example.com', 'new-pass')).resolves.toContain('localess_session=');
    await expect(login(t, 'me@example.com', 'old-pass')).rejects.toThrow();
  });

  it('changes the email with the current password, refusing one that is taken', async () => {
    const cookie = await login(t, 'me@example.com', 'new-pass');
    expect((await call(cookie, 'PUT', '/api/app/me/email', { email: 'moved@example.com' })).statusCode).toBe(403);
    expect((await call(cookie, 'PUT', '/api/app/me/email', { email: 'TAKEN@example.com', currentPassword: 'new-pass' })).statusCode).toBe(
      409,
    );
    const response = await call(cookie, 'PUT', '/api/app/me/email', { email: 'moved@example.com', currentPassword: 'new-pass' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ email: 'moved@example.com', emailVerified: false });
    await expect(login(t, 'moved@example.com', 'new-pass')).resolves.toContain('localess_session=');
  });

  it('changes the email of an account without a password only soon after signing in, ends other sessions, tells the old address', async () => {
    const user = await createUser(t, { email: 'oauth-only@example.com', role: 'VIEWER' });
    const signIn = async () => `${SESSION_COOKIE}=${(await t.app.get(SessionService).create(user.id)).token}`;
    const stale = await signIn();
    await t.db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) })
      .where(eq(sessions.userId, user.id));
    const other = await signIn();

    // A session signed in 11 minutes ago can't: a borrowed one would point the account at another address.
    const refused = await call(stale, 'PUT', '/api/app/me/email', { email: 'oauth-moved@example.com' });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: 'RECENT_SIGN_IN_REQUIRED', message: 'Sign in again to change your email' });

    const mail = t.app.get(MailService);
    vi.spyOn(mail, 'enabled', 'get').mockReturnValue(true);
    const send = vi.spyOn(mail, 'send').mockResolvedValue();
    const fresh = await signIn();
    const moved = await call(fresh, 'PUT', '/api/app/me/email', { email: 'oauth-moved@example.com' });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ email: 'oauth-moved@example.com', emailVerified: false });

    // The other sessions end; the old address is told where the account went.
    expect((await call(fresh, 'GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call(stale, 'GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await call(other, 'GET', '/api/auth/me')).statusCode).toBe(401);
    await mail.whenIdle();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toMatchObject({ to: 'oauth-only@example.com', subject: 'Your Localess email was changed' });
    expect(send.mock.calls[0][0].text).toContain('to oauth-moved@example.com');
    vi.restoreAllMocks();
  });

  it('sets a first password on an account without one only soon after signing in', async () => {
    const user = await createUser(t, { email: 'no-password@example.com', role: 'VIEWER' });
    const signIn = async () => `${SESSION_COOKIE}=${(await t.app.get(SessionService).create(user.id)).token}`;
    const stale = await signIn();
    await t.db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) })
      .where(eq(sessions.userId, user.id));

    const refused = await call(stale, 'PUT', '/api/app/me/password', { newPassword: 'borrowed-pass' });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: 'RECENT_SIGN_IN_REQUIRED', message: 'Sign in again to set a password' });
    await expect(login(t, 'no-password@example.com', 'borrowed-pass')).rejects.toThrow();

    const fresh = await signIn();
    expect((await call(fresh, 'PUT', '/api/app/me/password', { newPassword: 'own-pass' })).statusCode).toBe(204);
    await expect(login(t, 'no-password@example.com', 'own-pass')).resolves.toContain('localess_session=');
  });

  it('is open to a signed-in user without a role (@SignedIn), as is who is signed in', async () => {
    await createUser(t, { email: 'pending@example.com', password: 'pending-pass', role: null });
    const cookie = await login(t, 'pending@example.com', 'pending-pass');
    expect((await call(cookie, 'GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call(cookie, 'PATCH', '/api/app/me', { displayName: 'Pending' })).json()).toMatchObject({ displayName: 'Pending' });
    expect(
      (await call(cookie, 'PUT', '/api/app/me/password', { currentPassword: 'pending-pass', newPassword: 'pending-2' })).statusCode,
    ).toBe(204);
    // Everything else needs a role.
    expect((await call(cookie, 'GET', '/api/app/spaces/names')).statusCode).toBe(403);
  });
});
