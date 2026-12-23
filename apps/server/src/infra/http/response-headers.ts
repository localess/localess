import { readFileSync } from 'node:fs';

import type { FastifyInstance, FastifyRequest } from 'fastify';

import { isManagementApiUrl } from './v1/api-paths.js';

/*
 * Headers every response gets, API and SPA alike (the SPA's own security headers are in static-site.ts).
 */

/** One year, the host only: no `includeSubDomains` (other sites may share the domain) and no `preload` (hard to undo). */
export const HSTS = 'max-age=31536000';

/** Names the server's version on every Management API answer, so a client can tell what this Localess supports. */
export const VERSION_HEADER = 'x-localess-version';

/**
 * The server's own `package.json` version, the same relative path from `src`, `dist` and the image. Not `BUILD_VERSION`
 * (assets/version.json): a self-built image may set that to any text, and clients compare this one.
 */
export const SERVER_VERSION = (JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string })
  .version;

/** The session API: answers about the signed-in user, never stored by a browser or a shared cache. */
const PRIVATE_API = /^\/api\/(app|auth|config)(\/|\?|$)/;

export const isPrivateApiUrl = (url: string | undefined): boolean => !!url && PRIVATE_API.test(url);

/**
 * HTTPS only: a browser ignores the header over HTTP, and a plain-HTTP install (a laptop, an intranet) must not be told
 * it is HTTPS. `request.protocol` is `https` behind a TLS-terminating proxy only when LOCALESS_TRUST_PROXY lists it.
 */
const isHttps = (request: FastifyRequest): boolean => request.protocol === 'https';

export function registerResponseHeaders(fastify: FastifyInstance): void {
  fastify.addHook('onSend', async (request, reply) => {
    if (isHttps(request)) void reply.header('strict-transport-security', HSTS);
    // The Management API is live data: nothing under it may be cached, errors answered before its guard (bad JSON, an
    // unsupported content type, an oversized body, an unknown route) included. The guard sets the same header.
    if (isManagementApiUrl(request.url)) void reply.header('cache-control', 'no-store').header(VERSION_HEADER, SERVER_VERSION);
    // A route that chose its own (asset files and thumbnails: private, immutable) keeps it.
    else if (isPrivateApiUrl(request.url) && !reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
  });
}
