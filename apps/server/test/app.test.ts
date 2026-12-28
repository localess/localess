import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.factory.js';
import { BUILD_TIME, SERVER_VERSION } from '../src/infra/build-info.js';
import { loadConfig } from '../src/infra/config/config.js';
import { createTestDatabase, TestDatabase } from './database.js';

// The shape of a production index.html: the bundles by src, the stylesheet loader inline, a JSON block that never runs.
const LOADER = "document.querySelectorAll('link[data-beasties-media]').forEach(function(l){l.media='all'})";
const INDEX_HTML = [
  '<html><head><script src="scripts/theme-init.js"></script></head><body>localess',
  '<script src="main-ABCDEF12.js" type="module"></script>',
  `<script>${LOADER}</script>`,
  '<script type="application/json">{"data":true}</script>',
  '</body></html>',
].join('');
const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

describe('HTTP app', () => {
  let db: TestDatabase;
  let staticDir: string;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    db = await createTestDatabase();
    staticDir = await mkdtemp(join(tmpdir(), 'localess-static-'));
    await writeFile(join(staticDir, 'index.html'), INDEX_HTML);
    await writeFile(join(staticDir, 'main-ABCDEF12.js'), 'console.log(1)');
    await writeFile(join(staticDir, 'ngsw-worker.js'), '// sw');
    await writeFile(join(staticDir, 'favicon.ico'), 'icon');

    app = await createApp(
      loadConfig({
        DATABASE_URL: db.url,
        LOCALESS_STATIC_DIR: staticDir,
        LOCALESS_LOG_LEVEL: 'error',
        LOCALESS_SECRET_KEY: 'test-secret-key-test-secret-key-0123',
      }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await db?.drop();
    await rm(staticDir, { recursive: true, force: true });
  });

  const get = (url: string, method: 'GET' | 'POST' | 'HEAD' = 'GET', headers: Record<string, string> = {}) =>
    app.getHttpAdapter().getInstance().inject({ method, url, headers });

  it('migrates the database on boot', async () => {
    const response = await get('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('serves index.html at the root with no-cache and security headers', async () => {
    const response = await get('/');
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('localess');
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy-report-only']).toBeUndefined();
  });

  it('enforces a CSP that allows only the inline scripts of the built index.html, by hash', async () => {
    const csp = (await get('/')).headers['content-security-policy'] as string;
    expect(csp).toContain("default-src 'self'");
    const scriptSrc = csp.split('; ').find(it => it.startsWith('script-src '));
    // The loader's hash and nothing else: no 'unsafe-inline', no 'unsafe-hashes', no hash for the JSON block.
    expect(scriptSrc).toBe(`script-src 'self' ${sha256(LOADER)}`);
    // Uploads from a link are downloaded by the browser.
    expect(csp).toContain("connect-src 'self' https:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    // Client-side routes are the same page.
    expect((await get('/features/spaces/abc/contents')).headers['content-security-policy']).toBe(csp);
  });

  it('sends HSTS over HTTPS only, the API included', async () => {
    expect((await get('/')).headers['strict-transport-security']).toBeUndefined();
    expect((await get('/api/health')).headers['strict-transport-security']).toBeUndefined();
    // inject comes from loopback, which LOCALESS_TRUST_PROXY trusts by default: X-Forwarded-Proto is believed.
    const https = { 'x-forwarded-proto': 'https' };
    expect((await get('/', 'GET', https)).headers['strict-transport-security']).toBe('max-age=31536000');
    expect((await get('/api/health', 'GET', https)).headers['strict-transport-security']).toBe('max-age=31536000');
    expect((await get('/api/cdn/v1/does-not-exist', 'GET', https)).headers['strict-transport-security']).toBe('max-age=31536000');
  });

  it('answers the session API with no-store, unless a route chose its own cache-control', async () => {
    for (const url of ['/api/config', '/api/auth/me', '/api/app/spaces', '/api/app/does-not-exist', '/api/management/v1/spaces/x']) {
      expect((await get(url)).headers['cache-control'], url).toBe('no-store');
    }
    // A prefix only, not a lookalike path; the health check and the CDN API decide their own caching.
    expect((await get('/api/configuration')).headers['cache-control']).not.toBe('no-store');
    expect((await get('/api/health')).headers['cache-control']).toBeUndefined();
    expect((await get('/api/cdn/v1/does-not-exist')).headers['cache-control']).not.toBe('no-store');
  });

  it('names the release and its build time on every answer: pages, files, each API, errors', async () => {
    const urls = ['/', '/favicon.ico', '/api/health', '/api/config', '/api/app/spaces', '/api/app/does-not-exist'];
    for (const url of [...urls, '/api/cdn/v1/does-not-exist', '/api/management/v1/spaces/x']) {
      const { headers } = await get(url);
      expect(headers['x-localess-version'], url).toBe(SERVER_VERSION);
      // Undefined in a checkout without `pnpm version:generate`.
      expect(headers['x-localess-build-time'], url).toBe(BUILD_TIME);
    }
  });

  it('falls back to index.html for client-side routes', async () => {
    const response = await get('/features/spaces/abc/contents');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('localess');
  });

  it('serves hashed bundles as immutable and the service worker as no-cache', async () => {
    const bundle = await get('/main-ABCDEF12.js');
    expect(bundle.statusCode).toBe(200);
    expect(bundle.headers['cache-control']).toBe('public,max-age=31536000,immutable');

    const worker = await get('/ngsw-worker.js');
    expect(worker.headers['cache-control']).toBe('no-cache');

    const plain = await get('/favicon.ico');
    expect(plain.statusCode).toBe(200);
    expect(plain.headers['cache-control']).toBeUndefined();
  });

  it('keeps JSON 404s for unknown API routes, without SPA security headers', async () => {
    const response = await get('/api/cdn/v1/does-not-exist');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ statusCode: 404 });
    expect(response.headers['content-security-policy']).toBeUndefined();
  });

  it('does not answer non-GET client routes with index.html', async () => {
    const response = await get('/features', 'POST');
    expect(response.statusCode).toBe(404);
  });
});
