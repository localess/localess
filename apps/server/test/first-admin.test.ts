import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PasswordResetService } from '../src/auth/services/password-reset.service.js';
import { APP_CONFIG, type AppConfig } from '../src/infra/config/config.js';
import { spaces, tokens, userCredentials, users } from '../src/infra/database/schema.js';
import { FirstAdminRepository } from '../src/modules/users/repositories/first-admin.repository.js';
import { firstAdminBanner, FirstAdminService } from '../src/modules/users/services/first-admin.service.js';
import { INITIAL_ADMIN_FILE } from '../src/shared/utils/initial-admin-file.js';
import { api, createTestApp, login, readSpaces, TestApp } from './test-app.js';

describe('first admin', () => {
  let t: TestApp | undefined;
  let dataDir: string | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    await t?.close();
    t = undefined;
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  it('is created on boot from LOCALESS_ADMIN_* together with the Hello World space', async () => {
    t = await createTestApp({ LOCALESS_ADMIN_EMAIL: 'root@example.com', LOCALESS_ADMIN_PASSWORD: 'root-pass' });
    const rows = await t.db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'root@example.com', role: 'admin', emailVerified: true, displayName: 'Admin' });
    const spaceRows = await readSpaces(t.db);
    expect(spaceRows).toHaveLength(1);
    expect(spaceRows[0]).toMatchObject({
      name: 'Hello World',
      locales: [{ id: 'en', name: 'English' }],
      defaultLocale: { id: 'en', name: 'English' },
    });
    // Like every new space, the starter space has its system token.
    const spaceTokens = await t.db.select().from(tokens);
    expect(spaceTokens).toHaveLength(1);
    expect(spaceTokens[0]).toMatchObject({ spaceId: spaceRows[0].id, type: 'preview', name: 'System Preview Token', system: true });
    await expect(login(t, 'root@example.com', 'root-pass')).resolves.toContain('localess_session=');
    // The password sits in the container's environment: it must be replaced at first sign-in.
    expect(await t.db.select({ required: userCredentials.passwordChangeRequired }).from(userCredentials)).toEqual([{ required: true }]);
  });

  it('does nothing on boot once any user exists', async () => {
    t = await createTestApp({ LOCALESS_ADMIN_EMAIL: 'root@example.com', LOCALESS_ADMIN_PASSWORD: 'root-pass' });
    await t.app.get(FirstAdminService).onApplicationBootstrap();
    expect(await t.db.select().from(users)).toHaveLength(1);
    expect(await t.db.select().from(spaces)).toHaveLength(1);
  });

  it('refuses short passwords and existing emails', async () => {
    t = await createTestApp();
    const service = t.app.get(FirstAdminService);
    await expect(service.create({ email: 'a@example.com', password: '123' })).rejects.toThrow(/at least 6/);
    await service.create({ email: 'a@example.com', password: 'secret1' });
    await expect(service.create({ email: 'A@example.com', password: 'secret1' })).rejects.toThrow(/already exists/);
  });

  it('refuses an email taken between the check and the insert with a conflict, creating no user nor space', async () => {
    t = await createTestApp();
    const service = t.app.get(FirstAdminService);
    await service.create({ email: 'a@example.com', password: 'secret1' });
    vi.spyOn(FirstAdminRepository.prototype, 'existsEmail').mockResolvedValueOnce(false);
    await expect(service.create({ email: 'A@example.com', password: 'secret1' })).rejects.toMatchObject({
      status: 409,
      message: 'A user with the email A@example.com already exists',
    });
    expect(await t.db.$count(users)).toBe(1);
    expect(await t.db.$count(spaces)).toBe(1);
    expect(await t.db.$count(tokens)).toBe(1);
  });

  it('is created once when several instances boot on an empty database at the same moment; none fails to boot', async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'localess-test-data-'));
    t = await createTestApp();
    const config: AppConfig = { ...t.app.get<AppConfig>(APP_CONFIG), dataDir, firstAdmin: { email: 'root@example.com' } };
    const warn = vi.spyOn(Logger.prototype, 'warn');
    // Three instances: each its own service, all on the one database.
    const instances = [1, 2, 3].map(() => new FirstAdminService(config, t!.app.get(FirstAdminRepository)));

    await Promise.all(instances.map(it => it.onApplicationBootstrap()));

    expect(await t.db.select({ email: users.email }).from(users)).toEqual([{ email: 'root@example.com' }]);
    expect(await t.db.$count(spaces)).toBe(1);
    expect(await t.db.$count(tokens)).toBe(1);
    // One banner, and the file holds the password of the admin that exists.
    expect(warn.mock.calls.filter(([message]) => String(message).startsWith('Created the first admin'))).toHaveLength(1);
    const [, password] = /^password: (.+)$/m.exec(await readFile(join(dataDir, INITIAL_ADMIN_FILE), 'utf8'))!;
    await expect(login(t, 'root@example.com', password)).resolves.toContain('localess_session=');
  });

  it('is generated without LOCALESS_ADMIN_*: the sign-in is in the data directory until the password is changed', async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'localess-test-data-'));
    t = await createTestApp({ LOCALESS_DATA_DIR: dataDir }, { firstAdmin: true });
    const file = join(dataDir, INITIAL_ADMIN_FILE);
    const content = await readFile(file, 'utf8');
    const [, email] = /^email: (.+)$/m.exec(content)!;
    const [, password] = /^password: (.+)$/m.exec(content)!;
    expect(email).toBe('admin@localess.local');
    expect(password).toMatch(/^[\w-]{24}$/);
    // Readable by the server's user only.
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await t.db.select({ email: users.email, role: users.role }).from(users)).toEqual([{ email, role: 'admin' }]);

    const admin = api(t, await login(t, email, password));
    expect((await admin.put('/api/app/me/password', { currentPassword: password, newPassword: 'my-own-password' })).statusCode).toBe(204);
    await expect(stat(file)).rejects.toThrow(/ENOENT/);
  });

  it('takes LOCALESS_ADMIN_EMAIL with a generated password', async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'localess-test-data-'));
    t = await createTestApp({ LOCALESS_DATA_DIR: dataDir, LOCALESS_ADMIN_EMAIL: 'owner@example.com' });
    expect(await readFile(join(dataDir, INITIAL_ADMIN_FILE), 'utf8')).toMatch(/^email: owner@example.com$/m);
  });
});

describe('a password someone else chose', () => {
  let t: TestApp | undefined;

  afterEach(async () => {
    await t?.close();
    t = undefined;
  });

  it('must be changed before anything else: every other route answers 403 PASSWORD_CHANGE_REQUIRED', async () => {
    t = await createTestApp({ LOCALESS_ADMIN_EMAIL: 'root@example.com', LOCALESS_ADMIN_PASSWORD: 'root-pass' });
    const admin = api(t, await login(t, 'root@example.com', 'root-pass'));

    const me = await admin.get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().user).toMatchObject({ email: 'root@example.com', hasPassword: true, passwordChangeRequired: true });

    for (const response of [
      await admin.get('/api/app/spaces'),
      await admin.get('/api/app/users'),
      await admin.patch('/api/app/me', { displayName: 'Root' }),
      await admin.put('/api/app/me/email', { email: 'other@example.com', currentPassword: 'root-pass' }),
    ]) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: 'PASSWORD_CHANGE_REQUIRED' });
    }

    // The same password again is no change.
    const same = await admin.put('/api/app/me/password', { currentPassword: 'root-pass', newPassword: 'root-pass' });
    expect(same.statusCode).toBe(400);
    expect((await admin.get('/api/app/spaces')).statusCode).toBe(403);

    expect((await admin.put('/api/app/me/password', { currentPassword: 'root-pass', newPassword: 'root-own-pass' })).statusCode).toBe(204);
    expect((await admin.get('/api/app/spaces')).statusCode).toBe(200);
    expect((await admin.get('/api/auth/me')).json().user.passwordChangeRequired).toBeUndefined();
  });

  it('is cleared by a password reset too', async () => {
    t = await createTestApp({ LOCALESS_ADMIN_EMAIL: 'root@example.com', LOCALESS_ADMIN_PASSWORD: 'root-pass' });
    const admin = api(t, await login(t, 'root@example.com', 'root-pass'));
    const [user] = await t.db.select().from(users);
    const link = await t.app.get(PasswordResetService).createLink(user, 'http://localhost');
    const token = new URL(link.url).searchParams.get('token')!;
    expect((await admin.post('/api/auth/password-reset/confirm', { token, password: 'reset-pass' })).statusCode).toBe(204);
    const again = api(t, await login(t, 'root@example.com', 'reset-pass'));
    expect((await again.get('/api/app/spaces')).statusCode).toBe(200);
  });

  it('is asked of a user an admin adds, unless the admin says otherwise', async () => {
    t = await createTestApp({ LOCALESS_ADMIN_EMAIL: 'root@example.com', LOCALESS_ADMIN_PASSWORD: 'root-pass' });
    const root = api(t, await login(t, 'root@example.com', 'root-pass'));
    await root.put('/api/app/me/password', { currentPassword: 'root-pass', newPassword: 'root-own-pass' });

    const added = await root.post('/api/app/users', { email: 'new@example.com', password: 'given-pass', role: 'viewer' });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({ hasPassword: true, passwordChangeRequired: true });
    const newcomer = api(t, await login(t, 'new@example.com', 'given-pass'));
    expect((await newcomer.patch('/api/app/me', { displayName: 'New' })).statusCode).toBe(403);

    const trusted = await root.post('/api/app/users', {
      email: 'trusted@example.com',
      password: 'given-pass',
      role: 'viewer',
      passwordChangeRequired: false,
    });
    expect(trusted.json().passwordChangeRequired).toBeUndefined();
    const member = api(t, await login(t, 'trusted@example.com', 'given-pass'));
    expect((await member.patch('/api/app/me', { displayName: 'Trusted' })).statusCode).toBe(200);
  });
});

describe('the generated first admin in the log', () => {
  const sign = { email: 'admin@localess.local', password: 'NKGklmcUfrzfSIv686CWTRMk', file: '/data/initial-admin-password' };

  it('is boxed, so it stands out without colours (NO_COLOR, log collectors)', () => {
    expect(firstAdminBanner(sign, false).split('\n')).toEqual([
      'Created the first admin and the "Hello World" space. Sign in with this account and choose a new password:',
      '',
      '  ┌──────────────────────────────────────┐',
      '  │  email:    admin@localess.local      │',
      '  │  password: NKGklmcUfrzfSIv686CWTRMk  │',
      '  └──────────────────────────────────────┘',
      '',
      'Also in /data/initial-admin-password, deleted once the password is changed.',
    ]);
  });

  it("shows the email and password in bold bright green, back to the warning's yellow after each", () => {
    const banner = firstAdminBanner(sign, true);
    expect(banner).toContain('\x1b[1;92madmin@localess.local\x1b[22;33m');
    expect(banner).toContain('\x1b[1;92mNKGklmcUfrzfSIv686CWTRMk\x1b[22;33m');
    // The colour codes take no room: the box stays square.
    // eslint-disable-next-line no-control-regex -- the ANSI escapes are what is removed
    const lines = banner.replace(/\x1b\[[\d;]*m/g, '').split('\n');
    expect(new Set(lines.slice(2, 6).map(it => it.length)).size).toBe(1);
  });

  it('says it is shown once when the file could not be written', () => {
    expect(firstAdminBanner({ email: sign.email, password: sign.password }, false)).toMatch(/shown only this once\.$/);
  });
});
