import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SessionService } from '../src/auth/services/session.service.js';
import { SESSION_COOKIE } from '../src/auth/utils/session-cookie.js';
import { UserRepository } from '../src/modules/users/repositories/user.repository.js';
import { MailService } from '../src/shared/services/mail.service.js';
import { createTestApp, createUser, login, TestApp, XHR } from './test-app.js';

describe('own profile', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await createUser(t, { email: 'me@example.com', password: 'old-pass', role: 'viewer' });
    await createUser(t, { email: 'taken@example.com', password: 'whatever', role: 'viewer' });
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

  it('answers 409, not 500, when the new email is taken between the check and the update, and changes nothing', async () => {
    const cookie = await login(t, 'taken@example.com', 'whatever');
    vi.spyOn(UserRepository.prototype, 'existsByEmail').mockResolvedValueOnce(false);
    const response = await call(cookie, 'PUT', '/api/app/me/email', { email: 'ME@example.com', currentPassword: 'whatever' });
    expect(response.statusCode).toBe(409);
    expect(response.json().message).toBe('A user with this email already exists');
    // Still signed in with the old address, and the session kept.
    expect((await call(cookie, 'GET', '/api/auth/me')).json()).toMatchObject({ user: { email: 'taken@example.com' } });
    vi.restoreAllMocks();
  });

  it('changes the email with the current password, refusing one that is taken', async () => {
    const cookie = await login(t, 'me@example.com', 'new-pass');
    expect((await call(cookie, 'PUT', '/api/app/me/email', { email: 'moved@example.com' })).statusCode).toBe(400);
    expect((await call(cookie, 'PUT', '/api/app/me/email', { email: 'moved@example.com', currentPassword: 'wrong' })).statusCode).toBe(403);
    expect((await call(cookie, 'PUT', '/api/app/me/email', { email: 'TAKEN@example.com', currentPassword: 'new-pass' })).statusCode).toBe(
      409,
    );
    const response = await call(cookie, 'PUT', '/api/app/me/email', { email: 'moved@example.com', currentPassword: 'new-pass' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ email: 'moved@example.com', emailVerified: false });
    await expect(login(t, 'moved@example.com', 'new-pass')).resolves.toContain('localess_session=');
  });

  it('ends the other sessions and tells the old address when the email changes', async () => {
    const user = await createUser(t, { email: 'mover@example.com', password: 'mover-pass', role: 'viewer' });
    // Sessions made directly: this file's sign-ins stay under the login rate limit.
    const signIn = async () => `${SESSION_COOKIE}=${(await t.app.get(SessionService).create(user.id)).token}`;
    const other = await signIn();
    const current = await signIn();
    const mail = t.app.get(MailService);
    vi.spyOn(mail, 'enabled', 'get').mockReturnValue(true);
    const send = vi.spyOn(mail, 'send').mockResolvedValue();

    const moved = await call(current, 'PUT', '/api/app/me/email', { email: 'moved-away@example.com', currentPassword: 'mover-pass' });
    expect(moved.statusCode).toBe(200);
    expect((await call(current, 'GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call(other, 'GET', '/api/auth/me')).statusCode).toBe(401);
    await mail.whenIdle();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toMatchObject({ to: 'mover@example.com', subject: 'Your Localess email was changed' });
    expect(send.mock.calls[0][0].text).toContain('to moved-away@example.com');
    vi.restoreAllMocks();
  });

  it('refuses email and password changes on an account without a password: only a reset link sets one', async () => {
    // An account added without a password (Admin → Users leaves it empty) until its reset link is used.
    const user = await createUser(t, { email: 'no-password@example.com', role: 'viewer' });
    const cookie = `${SESSION_COOKIE}=${(await t.app.get(SessionService).create(user.id)).token}`;

    expect((await call(cookie, 'PUT', '/api/app/me/password', { newPassword: 'borrowed-pass' })).statusCode).toBe(400);
    const password = await call(cookie, 'PUT', '/api/app/me/password', { currentPassword: 'anything', newPassword: 'borrowed-pass' });
    expect(password.statusCode).toBe(403);
    expect(password.json()).toMatchObject({ message: 'Current password is incorrect' });
    const email = await call(cookie, 'PUT', '/api/app/me/email', { email: 'elsewhere@example.com', currentPassword: 'anything' });
    expect(email.statusCode).toBe(403);
    await expect(login(t, 'no-password@example.com', 'borrowed-pass')).rejects.toThrow();
  });

  it('is open to a signed-in user without a role (@SignedIn), as is who is signed in', async () => {
    await createUser(t, { email: 'pending@example.com', password: 'pending-pass', role: null });
    const cookie = await login(t, 'pending@example.com', 'pending-pass');
    expect((await call(cookie, 'GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call(cookie, 'PATCH', '/api/app/me', { displayName: 'Pending' })).json()).toMatchObject({ displayName: 'Pending' });
    expect(
      (await call(cookie, 'PUT', '/api/app/me/password', { currentPassword: 'pending-pass', newPassword: 'pending-2' })).statusCode,
    ).toBe(204);
    // The list of their spaces answers, empty; everything else needs a role.
    expect((await call(cookie, 'GET', '/api/app/spaces/names')).json()).toEqual([]);
    expect((await call(cookie, 'GET', '/api/app/users')).statusCode).toBe(403);
  });
});
