import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { sessions, users } from '../src/infra/database/schema.js';
import { createTestApp, createUser, login, sessionCookie, TestApp, XHR } from './test-app.js';

describe('authentication', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await createUser(t, { email: 'admin@example.com', password: 'admin-pass', role: 'ADMIN' });
    await createUser(t, {
      email: 'Editor@Example.com',
      password: 'editor-pass',
      role: 'VIEWER',
    });
  });

  afterAll(() => t?.close());

  // This file signs in far more often than a person would; only the rate-limit test lowers it.
  beforeEach(() => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '1000';
  });

  const me = (cookie?: string) => t.request({ method: 'GET', url: '/api/auth/me', headers: cookie ? { cookie } : {} });

  it('signs in with email and password and sets a hardened session cookie', async () => {
    const response = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'admin@example.com', password: 'admin-pass' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ email: 'admin@example.com', role: 'ADMIN', hasPassword: true });
    expect(response.json().user).not.toHaveProperty('permissions');
    expect(response.json().user).not.toHaveProperty('lock');

    const cookie = response.cookies.find(it => it.name === 'localess_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('matches emails case-insensitively', async () => {
    const cookie = await login(t, 'editor@example.com', 'editor-pass');
    const response = await me(cookie);
    expect(response.json().user).toMatchObject({ email: 'Editor@Example.com', role: 'VIEWER' });
  });

  it('answers wrong passwords and unknown emails with the same 401', async () => {
    const wrong = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'admin@example.com', password: 'nope' },
    });
    const unknown = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'ghost@example.com', password: 'nope' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().message).toBe(unknown.json().message);
  });

  it('validates the login body', async () => {
    const response = await t.request({ method: 'POST', url: '/api/auth/login', headers: XHR, payload: { email: 'not-an-email' } });
    expect(response.statusCode).toBe(400);
  });

  it('requires a session for /api/auth/me', async () => {
    expect((await me()).statusCode).toBe(401);
    expect((await me('localess_session=forged')).statusCode).toBe(401);
  });

  it('stores only a hash of the session token', async () => {
    const cookie = await login(t, 'admin@example.com', 'admin-pass');
    const raw = cookie.split('=')[1];
    const rows = await t.db.select({ id: sessions.id }).from(sessions);
    expect(rows.some(row => row.id === raw)).toBe(false);
    expect(rows.every(row => /^[0-9a-f]{64}$/.test(row.id))).toBe(true);
  });

  it('rejects state-changing requests without X-Requested-With (CSRF)', async () => {
    const response = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'admin-pass' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('logs out by revoking the session and clearing the cookie', async () => {
    const cookie = await login(t, 'admin@example.com', 'admin-pass');
    const response = await t.request({ method: 'POST', url: '/api/auth/logout', headers: { ...XHR, cookie } });
    expect(response.statusCode).toBe(204);
    expect(response.cookies.find(it => it.name === 'localess_session')?.value).toBe('');
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it('rejects expired sessions', async () => {
    const cookie = await login(t, 'admin@example.com', 'admin-pass');
    await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await me(cookie)).statusCode).toBe(401);
  });

  it('blocks disabled users, including their existing sessions', async () => {
    const user = await createUser(t, { email: 'leaver@example.com', password: 'leaver-pass', role: 'VIEWER' });
    const cookie = await login(t, 'leaver@example.com', 'leaver-pass');
    await t.db.update(users).set({ disabled: true }).where(eq(users.id, user.id));
    expect((await me(cookie)).statusCode).toBe(401);
    const again = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'leaver@example.com', password: 'leaver-pass' },
    });
    expect(again.statusCode).toBe(401);
  });

  it('applies role changes immediately, without signing in again', async () => {
    const user = await createUser(t, { email: 'promoted@example.com', password: 'promo-pass', role: 'VIEWER' });
    const cookie = await login(t, 'promoted@example.com', 'promo-pass');
    expect((await t.request({ method: 'GET', url: '/api/app/users', headers: { cookie } })).statusCode).toBe(403);
    await t.db.update(users).set({ role: 'ADMIN' }).where(eq(users.id, user.id));
    expect((await t.request({ method: 'GET', url: '/api/app/users', headers: { cookie } })).statusCode).toBe(200);
  });

  it('rate-limits login attempts per client', async () => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '2';
    const attempt = () =>
      t.request({
        method: 'POST',
        url: '/api/auth/login',
        headers: XHR,
        payload: { email: 'x@example.com', password: 'y' },
        remoteAddress: '10.9.8.7',
      });
    expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(401);
    const limited = await attempt();
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    // Other clients are unaffected.
    const other = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'x@example.com', password: 'y' },
      remoteAddress: '10.9.8.6',
    });
    expect(other.statusCode).toBe(401);
  });

  it('ignores X-Forwarded-For from a client that is not a trusted proxy', async () => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '2';
    const attempt = (forged: string) =>
      t.request({
        method: 'POST',
        url: '/api/auth/login',
        headers: { ...XHR, 'x-forwarded-for': forged },
        payload: { email: 'direct@example.com', password: 'y' },
        remoteAddress: '203.0.113.5',
      });
    expect((await attempt('198.51.100.1')).statusCode).toBe(401);
    expect((await attempt('198.51.100.2')).statusCode).toBe(401);
    expect((await attempt('198.51.100.3')).statusCode).toBe(429);
  });

  it('limits the client a trusted proxy forwards, not an address forged before it', async () => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '2';
    const attempt = (forwardedFor: string) =>
      t.request({
        method: 'POST',
        url: '/api/auth/login',
        headers: { ...XHR, 'x-forwarded-for': forwardedFor },
        payload: { email: 'proxied@example.com', password: 'y' },
        // A proxy on the private network: trusted by the default LOCALESS_TRUST_PROXY.
        remoteAddress: '10.0.0.2',
      });
    // What nginx's proxy_add_x_forwarded_for sends: the client's own header, then the address it connected from.
    expect((await attempt('1.1.1.1, 198.51.100.7')).statusCode).toBe(401);
    expect((await attempt('2.2.2.2, 198.51.100.7')).statusCode).toBe(401);
    expect((await attempt('3.3.3.3, 198.51.100.7')).statusCode).toBe(429);
    expect((await attempt('198.51.100.8')).statusCode).toBe(401);
  });

  const signIn = (email: string, password: string, remoteAddress: string) =>
    t.request({ method: 'POST', url: '/api/auth/login', headers: XHR, payload: { email, password }, remoteAddress });

  it('refuses an email from one client after 10 sign-ins, the right password too; other clients keep their own count', async () => {
    await createUser(t, { email: 'guessed@example.com', password: 'guessed-pass', role: 'VIEWER' });
    const attacker = '203.0.113.1';
    for (let n = 1; n <= 9; n++)
      expect((await signIn(n % 2 ? 'GUESSED@example.com' : 'guessed@example.com', 'wrong', attacker)).statusCode).toBe(401);
    // A success before the limit starts the count again.
    expect((await signIn('guessed@example.com', 'guessed-pass', attacker)).statusCode).toBe(200);
    for (let n = 1; n <= 10; n++) expect((await signIn('guessed@example.com', 'wrong', attacker)).statusCode).toBe(401);

    const limited = await signIn('guessed@example.com', 'guessed-pass', attacker);
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(800);
    expect(limited.json().message).toBe('Rate limit exceeded, retry in 15 minutes');
    // The owner, from their own client, signs in; the guesser stays refused.
    expect((await signIn('guessed@example.com', 'guessed-pass', '198.51.100.20')).statusCode).toBe(200);
    expect((await signIn('guessed@example.com', 'guessed-pass', attacker)).statusCode).toBe(429);
    // Other emails from that client are unaffected.
    expect((await signIn('admin@example.com', 'admin-pass', attacker)).statusCode).toBe(200);
  });

  it('refuses an email after 100 sign-ins from any clients, the right password too, until one succeeds', async () => {
    await createUser(t, { email: 'spread@example.com', password: 'spread-pass', role: 'VIEWER' });
    // Nine from each client: under the per-client limit, 99 in all.
    for (let client = 1; client <= 11; client++) {
      const results = await Promise.all(Array.from({ length: 9 }, () => signIn('spread@example.com', 'wrong', `192.0.2.${client}`)));
      expect(results.map(it => it.statusCode)).toEqual(Array(9).fill(401));
    }
    expect((await signIn('spread@example.com', 'wrong', '192.0.2.50')).statusCode).toBe(401);

    const limited = await signIn('spread@example.com', 'spread-pass', '192.0.2.51');
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(800);
    // Other emails are unaffected.
    expect((await signIn('admin@example.com', 'admin-pass', '192.0.2.51')).statusCode).toBe(200);
  });

  it('counts parallel sign-ins before their passwords are checked: none get past the limit', async () => {
    const results = await Promise.all(Array.from({ length: 15 }, () => signIn('parallel@example.com', 'wrong', '203.0.113.99')));
    const codes = results.map(it => it.statusCode).sort();
    expect(codes).toEqual([...Array(10).fill(401), ...Array(5).fill(429)]);
  });

  it('keeps the health check public', async () => {
    expect((await t.request({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
  });

  it('issues a new session per login', async () => {
    const first = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'admin@example.com', password: 'admin-pass' },
    });
    const second = await t.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: XHR,
      payload: { email: 'admin@example.com', password: 'admin-pass' },
    });
    expect(sessionCookie(first)).not.toBe(sessionCookie(second));
  });
});
