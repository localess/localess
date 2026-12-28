import { Server } from 'node:http';

import type { FastifyInstance } from 'fastify';

const INTERVAL_MS = 100;

/**
 * Lets the server stop as soon as its last request is answered. Closing waits for every connection, and Node closes only
 * those idle at that moment: one still being answered then stays open, idle, for Fastify's keep-alive of 72 seconds,
 * longer than a platform waits before it kills the container. HTTP/2 connections close by themselves.
 */
export function registerIdleClose(fastify: FastifyInstance): void {
  fastify.addHook('preClose', done => {
    const server: unknown = fastify.server;
    if (server instanceof Server && server.listening) {
      const timer = setInterval(() => server.closeIdleConnections(), INTERVAL_MS);
      server.once('close', () => clearInterval(timer));
    }
    done();
  });
}
