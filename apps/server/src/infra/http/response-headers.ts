import type { FastifyInstance, FastifyRequest } from 'fastify';

import { BUILD_TIME, SERVER_VERSION } from '../build-info.js';
import { isManagementApiUrl } from './v1/api-paths.js';

/*
 * Headers every response gets, API and SPA alike (the SPA's own security headers are in static-site.ts). Not the event
 * streams: Nest writes those to the socket itself, past the hooks.
 */

/** One year, the host only: no `includeSubDomains` (other sites may share the domain) and no `preload` (hard to undo). */
export const HSTS = 'max-age=31536000';

/**
 * The release that made the answer, so a client can tell what this Localess supports (the CLI does). A cache may hold an
 * answer of the CDN API for a week: there it can name an older release than the one running.
 */
export const VERSION_HEADER = 'x-localess-version';

/** When that release was built. The UI compares it with its own build time, and asks for a reload when this one is newer. */
export const BUILD_TIME_HEADER = 'x-localess-build-time';

/** The session API: answers about the signed-in user, never stored by a browser or a shared cache. */
const PRIVATE_API = /^\/api\/(app|auth|config)(\/|\?|$)/;

export const isPrivateApiUrl = (url: string | undefined): boolean => !!url && PRIVATE_API.test(url);

/**
 * HTTPS only: a browser ignores the header over HTTP, and a plain-HTTP install (a laptop, an intranet) must not be told
 * it is HTTPS. `request.protocol` is `https` behind a TLS-terminating proxy only when LOCALESS_TRUST_PROXY lists it.
 */
const isHttps = (request: FastifyRequest): boolean => request.protocol === 'https';

export function registerResponseHeaders(fastify: FastifyInstance, buildTime = BUILD_TIME): void {
  fastify.addHook('onSend', async (request, reply) => {
    void reply.header(VERSION_HEADER, SERVER_VERSION);
    if (buildTime) void reply.header(BUILD_TIME_HEADER, buildTime);
    if (isHttps(request)) void reply.header('strict-transport-security', HSTS);
    // The Management API is live data: nothing under it may be cached, errors answered before its guard (bad JSON, an
    // unsupported content type, an oversized body, an unknown route) included. The guard sets the same header.
    if (isManagementApiUrl(request.url)) void reply.header('cache-control', 'no-store');
    // What a link of the app reads on the CDN API must end with the link: a copy in a cache would outlive it.
    else if (request.apiToken?.temporary) void reply.header('cache-control', 'no-store');
    // A route that chose its own (asset files and thumbnails: private, immutable) keeps it.
    else if (isPrivateApiUrl(request.url) && !reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
  });
}
