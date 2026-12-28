import { Agent, get } from 'node:http';
import type { AddressInfo } from 'node:net';

import fastify from 'fastify';
import { expect, it } from 'vitest';

import { registerIdleClose } from './idle-close.js';

it('answers the running request, then closes without waiting for its keep-alive connection', async () => {
  const app = fastify();
  registerIdleClose(app);
  let arrived = () => {};
  const running = new Promise<void>(resolve => (arrived = resolve));
  app.get('/slow', async () => {
    arrived();
    await new Promise(resolve => setTimeout(resolve, 300));
    return 'done';
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const agent = new Agent({ keepAlive: true });
  const answer = new Promise<string>((resolve, reject) => {
    get({ port: (app.server.address() as AddressInfo).port, path: '/slow', agent }, response => {
      let body = '';
      response.on('data', chunk => (body += String(chunk))).on('end', () => resolve(body));
    }).on('error', reject);
  });
  await running;
  const started = Date.now();
  await app.close();
  expect(Date.now() - started).toBeLessThan(3000);
  expect(await answer).toBe('done');
  agent.destroy();
});
