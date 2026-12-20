import { Logger } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app.factory.js';
import { loadConfig } from '../src/infra/config/config.js';
import { newUuid } from '../src/infra/database/id.js';
import { integrationSettings, webhooks } from '../src/infra/database/schema.js';
import { createSecretBox, keyIdOf, sealedKeyId, SECRET_BOX, type SecretBox } from '../src/infra/secrets/secret-box.js';
import { SealedValueRepository } from '../src/shared/repositories/sealed-value.repository.js';
import { IntegrationService } from '../src/shared/services/integration.service.js';
import { SecretResealService } from '../src/shared/services/secret-reseal.service.js';
import { openWebhookHeaders, openWebhookSecret, sealWebhookHeaders, sealWebhookSecret } from '../src/shared/utils/webhook-secrets.js';
import { S1 } from './ids.js';
import { createTestApp, createUser, insertSpace, type TestApp } from './test-app.js';

const OLD = 'old-secret-key-old-secret-key-0123';
const NEW = 'new-secret-key-new-secret-key-0123';
const OTHER = 'other-secret-key-other-secret-key-0';

describe('sealed values at boot, after a key rotation', () => {
  let t: TestApp;
  const booted: NestFastifyApplication[] = [];

  /** Another instance on the same database, with these keys; resolves once its boot reseal is done. */
  async function boot(keys: { LOCALESS_SECRET_KEY: string; LOCALESS_SECRET_KEY_PREVIOUS?: string }): Promise<NestFastifyApplication> {
    const config = loadConfig({
      DATABASE_URL: t.database.url,
      LOCALESS_STATIC_DIR: '',
      LOCALESS_STORAGE_DIR: t.storageDir,
      LOCALESS_LOG_LEVEL: 'error',
      ...keys,
    });
    const app = await createApp({ ...config, firstAdmin: undefined });
    booted.push(app);
    await app.init();
    await app.get(SecretResealService).whenIdle();
    return app;
  }

  const stored = async () => (await t.db.select().from(integrationSettings).where(eq(integrationSettings.id, 'unsplash')))[0];
  const webhookId = newUuid();
  const storedWebhook = async () => (await t.db.select().from(webhooks).where(eq(webhooks.id, webhookId)))[0];

  beforeAll(async () => {
    t = await createTestApp({ LOCALESS_SECRET_KEY: OLD });
    const admin = await createUser(t, { email: 'admin@example.com', role: 'admin' });
    await t.app.get(IntegrationService).save('unsplash', { apiKey: 'ui-key-1234abcd' }, 'verified', admin.id);
    // A signed webhook with two headers: three more sealed values.
    const box = t.app.get<SecretBox>(SECRET_BOX);
    await insertSpace(t.db, { id: S1, name: 'S', locales: [{ id: 'en', name: 'English' }] });
    await t.db.insert(webhooks).values({
      id: webhookId,
      spaceId: S1,
      name: 'Site',
      url: 'https://example.com/hook',
      events: ['content.published'],
      secret: sealWebhookSecret(box, webhookId, 'whsec_c2VjcmV0'),
      headers: sealWebhookHeaders(box, webhookId, { Authorization: 'Bearer t0k3n', 'X-Site': 'a' }),
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const app of booted.splice(0)) await app.close();
  });

  afterAll(async () => {
    await t?.close();
  });

  it('runs nothing when the server has one key', async () => {
    const reseal = vi.spyOn(SealedValueRepository.prototype, 'reseal');
    await boot({ LOCALESS_SECRET_KEY: NEW });
    expect(reseal).not.toHaveBeenCalled();
    expect(sealedKeyId((await stored()).secrets)).toBe(keyIdOf(OLD));
  });

  it('leaves a value no key opens as it is, warns, and still boots', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const before = await stored();
    const app = await boot({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: OTHER });
    expect(await stored()).toEqual(before);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Can't open integration unsplash with any key of this server/));
    expect(await app.get(IntegrationService).resolve('unsplash')).toBeUndefined();
  });

  it('moves every value to the current key, updated_at kept, and the new key opens it', async () => {
    const before = await stored();
    const webhookBefore = await storedWebhook();
    const app = await boot({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: OLD });
    const after = await stored();
    expect(sealedKeyId(after.secrets)).toBe(keyIdOf(NEW));
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect((await storedWebhook()).updatedAt).toEqual(webhookBefore.updatedAt);
    expect(await app.get(IntegrationService).resolve('unsplash')).toMatchObject({ values: { apiKey: 'ui-key-1234abcd' } });
    // An instance on the new key alone now reads it.
    const next = await boot({ LOCALESS_SECRET_KEY: NEW });
    expect(await next.get(IntegrationService).resolve('unsplash')).toMatchObject({ values: { apiKey: 'ui-key-1234abcd' } });

    // The webhook's secret and each header value too.
    const webhook = await storedWebhook();
    expect([webhook.secret!, ...Object.values(webhook.headers!)].map(sealedKeyId)).toEqual([keyIdOf(NEW), keyIdOf(NEW), keyIdOf(NEW)]);
    const newOnly = await createSecretBox({ secretKey: NEW, dataDir: '/nonexistent' });
    expect(openWebhookSecret(newOnly, webhook)).toBe('whsec_c2VjcmV0');
    expect(openWebhookHeaders(newOnly, webhook)).toEqual({ Authorization: 'Bearer t0k3n', 'X-Site': 'a' });
  });

  it('two instances booting at once move each value once', async () => {
    await boot({ LOCALESS_SECRET_KEY: OLD, LOCALESS_SECRET_KEY_PREVIOUS: NEW });
    expect(sealedKeyId((await stored()).secrets)).toBe(keyIdOf(OLD));
    const reseal = vi.spyOn(SealedValueRepository.prototype, 'reseal');
    await Promise.all([
      boot({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: OLD }),
      boot({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: OLD }),
    ]);
    const results = await Promise.all(reseal.mock.results.map(it => it.value as ReturnType<SealedValueRepository['reseal']>));
    // The integration key, the webhook's secret and its two header values.
    expect(results.map(it => it.moved).sort()).toEqual([0, 4]);
    expect(sealedKeyId((await stored()).secrets)).toBe(keyIdOf(NEW));
  });
});
