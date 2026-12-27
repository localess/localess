import { randomBytes } from 'node:crypto';
import { type ClientHttp2Session, connect, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http2';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EventService } from '../src/infra/events/event.service.js';
import { probeHealth } from '../src/infra/health/probe.js';
import { S1 } from './ids.js';
import { createTestApp, insertSpace, multipart, TestApp, userWithAccess, XHR } from './test-app.js';

interface Answer {
  status: number | undefined;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** LOCALESS_HTTP2: unencrypted HTTP/2, as Cloud Run speaks it to the container with `--use-http2`. */
describe('HTTP/2', () => {
  let t: TestApp;
  let port: number;
  let session: ClientHttp2Session;
  let cookie: string;

  beforeAll(async () => {
    t = await createTestApp({ LOCALESS_HTTP2: 'true' });
    await insertSpace(t.db, { id: S1, name: 'One', locales: [{ id: 'en', name: 'English' }] });
    cookie = await userWithAccess(t, 'admin@example.com', { role: 'admin' });
    await t.app.listen(0, '127.0.0.1');
    port = (t.app.getHttpServer().address() as AddressInfo).port;
    session = connect(`http://127.0.0.1:${port}`);
  });

  afterAll(async () => {
    session?.destroy();
    await t?.close();
  });

  function send(headers: OutgoingHttpHeaders, body?: Buffer): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const request = session.request({ ...XHR, ...headers }, { endStream: !body });
      const chunks: Buffer[] = [];
      let answer: IncomingHttpHeaders & { ':status'?: number } = {};
      request
        .on('response', it => (answer = it))
        .on('data', (chunk: Buffer) => chunks.push(chunk))
        .on('end', () => resolve({ status: answer[':status'], headers: answer, body: Buffer.concat(chunks) }))
        .on('error', reject);
      if (body) request.end(body);
    });
  }

  it('signs in, with a Secure cookie when the proxy says HTTPS', async () => {
    const { status, headers } = await send(
      { ':method': 'POST', ':path': '/api/auth/login', 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
      Buffer.from(JSON.stringify({ email: 'admin@example.com', password: 'secret1' })),
    );
    expect(status).toBeLessThan(300);
    expect(headers['set-cookie']?.[0]).toMatch(/^localess_session=.*Secure/);
    expect(headers['strict-transport-security']).toBeDefined();
  });

  it('takes an upload over 32 MiB and sends the same bytes back', async () => {
    const bytes = randomBytes(40 * 1024 * 1024);
    const { payload, contentType } = multipart({}, { filename: 'large.bin', type: 'application/octet-stream', bytes });
    const uploaded = await send(
      { ':method': 'POST', ':path': `/api/app/spaces/${S1}/assets/files`, 'content-type': contentType, cookie },
      payload,
    );
    expect(uploaded.status, uploaded.body.toString().slice(0, 200)).toBe(201);
    const { id } = JSON.parse(uploaded.body.toString()) as { id: string };
    const downloaded = await send({ ':path': `/api/app/spaces/${S1}/assets/${id}/download`, cookie });
    expect(downloaded.status).toBe(200);
    expect(downloaded.body.equals(bytes)).toBe(true);
  });

  it("answers only HTTP/2, and the image's health check asks in the protocol it is told", async () => {
    await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
    expect(await probeHealth(port, true)).toBe(true);
    expect(await probeHealth(port, false)).toBe(false);
  });

  it('delivers live updates', async () => {
    const stream = session.request({ ':path': `/api/app/spaces/${S1}/events`, accept: 'text/event-stream', cookie });
    const status = await new Promise(resolve => stream.once('response', headers => resolve(headers[':status'])));
    expect(status).toBe(200);
    let received = '';
    const event = new Promise<void>(resolve =>
      stream.on('data', (chunk: Buffer) => {
        received += chunk.toString();
        if (received.includes('event: change')) resolve();
      }),
    );
    await t.app.get(EventService).publish({ spaceId: S1, entity: 'contents', op: 'updated' });
    await event;
    expect(received).toContain('"entity":"contents"');
    stream.close();
  });
});

describe('HTTP/1, the default', () => {
  it('answers browsers, and the health check', async () => {
    const t = await createTestApp();
    try {
      await t.app.listen(0, '127.0.0.1');
      const { port } = t.app.getHttpServer().address() as AddressInfo;
      expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
      expect(await probeHealth(port, false)).toBe(true);
    } finally {
      await t.close();
    }
    expect(await probeHealth(1, false)).toBe(false);
    expect(await probeHealth(1, true)).toBe(false);
  });
});

describe('shutdown', () => {
  // A platform gives a container a few seconds to stop, then kills it: an open tab must not use them up.
  it.each(['HTTP/1', 'HTTP/2'])('ends the live updates of an open tab at once (%s)', async protocol => {
    const t = await createTestApp({ LOCALESS_HTTP2: String(protocol === 'HTTP/2') });
    const cookie = await userWithAccess(t, 'admin@example.com', { role: 'admin' });
    await t.app.listen(0, '127.0.0.1');
    const origin = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}`;
    let ended: Promise<unknown>;
    let session: ClientHttp2Session | undefined;
    if (protocol === 'HTTP/2') {
      session = connect(origin);
      const stream = session.request({ ':path': '/api/app/events', cookie });
      await new Promise(resolve => stream.once('response', resolve));
      ended = new Promise(resolve => stream.resume().once('end', resolve));
    } else {
      const response = await fetch(`${origin}/api/app/events`, { headers: { cookie } });
      ended = response.text();
    }
    const started = Date.now();
    await t.close();
    await ended;
    expect(Date.now() - started).toBeLessThan(5000);
    session?.destroy();
  });
});
