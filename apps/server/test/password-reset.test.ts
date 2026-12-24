import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, onTestFinished, vi } from 'vitest';

import { PasswordResetService } from '../src/auth/services/password-reset.service.js';
import { SessionService } from '../src/auth/services/session.service.js';
import { SESSION_COOKIE } from '../src/auth/utils/session-cookie.js';
import { passwordResetTokens } from '../src/infra/database/schema.js';
import type { UserEntity } from '../src/shared/entities/user.entity.js';
import { MailMessage, MailService } from '../src/shared/services/mail.service.js';
import { createTestApp, createUser, login, TestApp, XHR } from './test-app.js';

const tokenFrom = (url: string) => new URL(url).searchParams.get('token') as string;

/** A reset request, once the email it starts in the background is done. */
async function resetRequest(t: TestApp, options: Parameters<TestApp['request']>[0]) {
  const response = await t.request(options);
  await t.app.get(PasswordResetService).whenIdle();
  return response;
}

describe('password reset', () => {
  let t: TestApp;
  let send: MockInstance<(message: MailMessage) => Promise<void>>;
  let target: UserEntity;
  let admin: UserEntity;

  beforeAll(async () => {
    t = await createTestApp({ LOCALESS_SMTP_URL: 'smtp://127.0.0.1:2525', LOCALESS_PUBLIC_URL: 'https://cms.example.com' });
    admin = await createUser(t, { email: 'admin@example.com', password: 'admin-pass', role: 'admin' });
    target = await createUser(t, { email: 'forgetful@example.com', password: 'old-pass', role: 'viewer' });
    await createUser(t, { email: 'manager@example.com', password: 'manager-pass', role: 'developer' });
    await createUser(t, { email: 'elsewhere@example.com', password: 'elsewhere-pass', role: 'viewer' });
    await createUser(t, { email: 'flooded@example.com', password: 'flooded-pass', role: 'viewer' });
    send = vi.spyOn(t.app.get(MailService), 'send').mockResolvedValue();
  });

  beforeEach(() => send.mockClear());
  afterAll(() => t?.close());

  const requestReset = (email: string) =>
    resetRequest(t, { method: 'POST', url: '/api/auth/password-reset/request', headers: XHR, payload: { email } });
  const confirm = (token: string, password: string) =>
    t.request({ method: 'POST', url: '/api/auth/password-reset/confirm', headers: XHR, payload: { token, password } });

  it('emails a single-use link that sets a new password and ends every session', async () => {
    const oldSession = await login(t, 'forgetful@example.com', 'old-pass');

    expect((await requestReset('FORGETFUL@example.com')).statusCode).toBe(204);
    expect(send).toHaveBeenCalledOnce();
    const message = send.mock.calls[0][0];
    expect(message.to).toBe('forgetful@example.com');
    const url = message.text.match(/https:\/\/\S+/)?.[0] as string;
    expect(url).toMatch(/^https:\/\/cms\.example\.com\/auth\/reset\/confirm\?token=/);

    expect((await confirm(tokenFrom(url), 'brand-new')).statusCode).toBe(204);
    expect((await t.request({ method: 'GET', url: '/api/auth/me', headers: { cookie: oldSession } })).statusCode).toBe(401);
    await expect(login(t, 'forgetful@example.com', 'brand-new')).resolves.toContain('localess_session=');

    expect((await confirm(tokenFrom(url), 'another-one')).statusCode).toBe(400);
  });

  it('lets every client sign in again after a reset, the ones over the sign-in limit too', async () => {
    // The route's own limit per client (10 a minute) would refuse first.
    vi.stubEnv('LOCALESS_LOGIN_RATE_LIMIT', '1000');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const user = await createUser(t, { email: 'locked@example.com', password: 'locked-pass', role: 'viewer' });
    const signIn = (password: string, remoteAddress: string) =>
      t.request({
        method: 'POST',
        url: '/api/auth/login',
        headers: XHR,
        payload: { email: 'locked@example.com', password },
        remoteAddress,
      });
    for (let n = 1; n <= 10; n++) expect((await signIn('wrong', '203.0.113.40')).statusCode).toBe(401);
    expect((await signIn('locked-pass', '203.0.113.40')).statusCode).toBe(429);

    const { url } = await t.app.get(PasswordResetService).createLink(user, 'https://cms.example.com');
    expect((await confirm(tokenFrom(url), 'unlocked-pass')).statusCode).toBe(204);
    expect((await signIn('unlocked-pass', '203.0.113.40')).statusCode).toBe(200);
  });

  it('links to LOCALESS_PUBLIC_URL whatever Host or X-Forwarded-Host the request carries', async () => {
    const response = await resetRequest(t, {
      method: 'POST',
      url: '/api/auth/password-reset/request',
      headers: { ...XHR, host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' },
      payload: { email: 'elsewhere@example.com' },
    });
    expect(response.statusCode).toBe(204);
    expect(send).toHaveBeenCalledOnce();
    const text = send.mock.calls[0][0].text;
    expect(text).toMatch(/https:\/\/cms\.example\.com\/auth\/reset\/confirm\?token=/);
    expect(text).not.toContain('evil.example');
  });

  it('sends one address at most 3 reset emails an hour, whatever client asks, until a reset is done', async () => {
    const ask = (remoteAddress: string, email = 'flooded@example.com') =>
      resetRequest(t, { method: 'POST', url: '/api/auth/password-reset/request', headers: XHR, payload: { email }, remoteAddress });
    expect((await ask('203.0.113.1')).statusCode).toBe(204);
    expect((await ask('203.0.113.2', 'FLOODED@example.com')).statusCode).toBe(204);
    expect((await ask('203.0.113.3')).statusCode).toBe(204);
    const limited = await ask('203.0.113.4');
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(3500);
    expect(limited.json().message).toBe('Rate limit exceeded, retry in 60 minutes');
    expect(send).toHaveBeenCalledTimes(3);
    // The same for an email without an account, so the limit doesn't tell which emails have one.
    for (const address of ['203.0.113.5', '203.0.113.6', '203.0.113.7'])
      expect((await ask(address, 'ghost@example.com')).statusCode).toBe(204);
    expect((await ask('203.0.113.8', 'ghost@example.com')).statusCode).toBe(429);

    expect((await confirm(tokenFrom(send.mock.calls[2][0].text.match(/https:\/\/\S+/)?.[0] as string), 'flooded-new')).statusCode).toBe(
      204,
    );
    expect((await ask('203.0.113.9')).statusCode).toBe(204);
  });

  it('answers the same 204 whether the email has an account and whatever SMTP does, logging a failure', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error('550 mailbox unavailable'));
    expect((await requestReset('manager@example.com')).statusCode).toBe(204);
    expect((await requestReset('nobody-at-all@example.com')).statusCode).toBe(204);
    expect(send).toHaveBeenCalledOnce();
    const lines = logged.mock.calls.map(([message]) => String(message));
    expect(lines).toEqual([expect.stringMatching(/^Password reset email to user \S+ failed: 550 mailbox unavailable$/)]);
    expect(lines.join()).not.toContain('manager@example.com');
    logged.mockRestore();
  });

  it('answers before the email is sent, so a slow SMTP server takes no longer than an unknown email', async () => {
    let finish: () => void = () => {};
    send.mockImplementationOnce(() => new Promise<void>(resolve => (finish = resolve)));
    const response = await t.request({
      method: 'POST',
      url: '/api/auth/password-reset/request',
      headers: XHR,
      payload: { email: 'manager@example.com' },
    });
    expect(response.statusCode).toBe(204);
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    let idle = false;
    const whenIdle = t.app
      .get(PasswordResetService)
      .whenIdle()
      .then(() => (idle = true));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(idle).toBe(false);
    finish();
    await whenIdle;
    expect(idle).toBe(true);
  });

  it('answers 204 for unknown emails without sending anything', async () => {
    expect((await requestReset('nobody@example.com')).statusCode).toBe(204);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects unknown and expired tokens, and short passwords', async () => {
    expect((await confirm('made-up', 'whatever1')).statusCode).toBe(400);

    await requestReset('forgetful@example.com');
    const token = tokenFrom(send.mock.calls[0][0].text.match(/https:\/\/\S+/)?.[0] as string);
    expect((await confirm(token, '123')).statusCode).toBe(400);
    await t.db.update(passwordResetTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await confirm(token, 'whatever1')).statusCode).toBe(400);
  });

  it('only stores hashes of reset tokens', async () => {
    await requestReset('forgetful@example.com');
    const token = tokenFrom(send.mock.calls[0][0].text.match(/https:\/\/\S+/)?.[0] as string);
    const rows = await t.db.select().from(passwordResetTokens);
    expect(rows.some(row => row.tokenHash === token)).toBe(false);
  });

  it('lets an admin create a reset link to hand over', async () => {
    const cookie = await login(t, 'admin@example.com', 'admin-pass');
    const response = await t.request({
      method: 'POST',
      url: `/api/app/users/${target.id}/password-reset-link`,
      headers: { ...XHR, cookie },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().url).toMatch(/^https:\/\/cms\.example\.com\/auth\/reset\/confirm\?token=/);
    expect((await confirm(tokenFrom(response.json().url), 'from-admin')).statusCode).toBe(204);
  });

  describe('voids the unused links of a user', () => {
    let n = 0;
    /** A user of its own per test, a link for them, and a session (made directly: no sign-in counts toward the limits). */
    async function withLink(password = 'own-pass') {
      const user = await createUser(t, { email: `voided-${++n}@example.com`, password, role: 'viewer' });
      const link = async () => tokenFrom((await t.app.get(PasswordResetService).createLink(user, 'https://cms.example.com')).url);
      const cookie = `${SESSION_COOKIE}=${(await t.app.get(SessionService).create(user.id)).token}`;
      return { user, token: await link(), link, cookie };
    }
    const put = (cookie: string, url: string, payload: object) => t.request({ method: 'PUT', url, headers: { ...XHR, cookie }, payload });
    /** From an address of the test's own: the confirm route's per-client limit counts the whole file otherwise. */
    const confirm = (token: string, password: string) =>
      t.request({
        method: 'POST',
        url: '/api/auth/password-reset/confirm',
        headers: XHR,
        payload: { token, password },
        remoteAddress: `198.51.100.${n}`,
      });
    const voided = async (token: string) => {
      const response = await confirm(token, 'taken-over');
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe('This reset link is invalid or has expired');
    };

    it('when the email changes: the link went to the old address', async () => {
      const { token, link, cookie } = await withLink();
      expect((await put(cookie, '/api/app/me/email', { email: `moved-${n}@example.com`, currentPassword: 'own-pass' })).statusCode).toBe(
        200,
      );
      await voided(token);
      expect((await confirm(await link(), 'after-move')).statusCode).toBe(204);
    });

    it('when the user changes their password', async () => {
      const { token, link, cookie } = await withLink();
      expect((await put(cookie, '/api/app/me/password', { currentPassword: 'own-pass', newPassword: 'new-own-pass' })).statusCode).toBe(
        204,
      );
      await voided(token);
      expect((await confirm(await link(), 'after-change')).statusCode).toBe(204);
    });

    it('when another of their links is used', async () => {
      const { token, link } = await withLink();
      expect((await confirm(await link(), 'from-the-other-link')).statusCode).toBe(204);
      await voided(token);
    });

    it('when the user is disabled', async () => {
      const { user, token } = await withLink();
      const cookie = `${SESSION_COOKIE}=${(await t.app.get(SessionService).create(admin.id)).token}`;
      const disabled = await t.request({
        method: 'PATCH',
        url: `/api/app/users/${user.id}/status`,
        headers: { ...XHR, cookie },
        payload: { disabled: true },
      });
      expect(disabled.statusCode).toBe(200);
      await voided(token);
    });

    it("but not another user's", async () => {
      const first = await withLink();
      const second = await withLink();
      expect((await confirm(first.token, 'first-reset')).statusCode).toBe(204);
      expect((await confirm(second.token, 'second-reset')).statusCode).toBe(204);
    });
  });

  it('hands out reset links to admins only', async () => {
    const cookie = await login(t, 'manager@example.com', 'manager-pass');
    const response = await t.request({
      method: 'POST',
      url: `/api/app/users/${admin.id}/password-reset-link`,
      headers: { ...XHR, cookie },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('password reset without SMTP', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await createUser(t, { email: 'someone@example.com', password: 'secret1', role: 'viewer' });
  });

  afterAll(() => t?.close());

  it('accepts the request but sends nothing and creates no token', async () => {
    const send = vi.spyOn(t.app.get(MailService), 'send');
    const response = await resetRequest(t, {
      method: 'POST',
      url: '/api/auth/password-reset/request',
      headers: XHR,
      payload: { email: 'someone@example.com' },
    });
    expect(response.statusCode).toBe(204);
    expect(send).not.toHaveBeenCalled();
    expect(await t.db.select().from(passwordResetTokens)).toHaveLength(0);
  });
});
