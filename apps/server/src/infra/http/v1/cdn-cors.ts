import type { FastifyInstance } from 'fastify';

import { isCdnApiUrl } from './api-paths.js';

/** How long a browser may reuse a preflight answer, in seconds (Chromium caps it at 2 hours). */
const PREFLIGHT_MAX_AGE = 86_400;

/**
 * CORS for the CDN API (and its legacy `/api/v1` path), called from customer sites: `Access-Control-Allow-Origin: *` on
 * every response (redirects and errors included), whether or not the request has an `Origin`, and no `Vary: Origin`.
 * Shared caches key on the URL only (Cloudflare ignores `Vary: Origin`, CloudFront leaves `Origin` out of its key), so
 * an echoed origin, or none for an SSR fetch, would be served to every other site reading the same URL. The CDN API
 * takes no cookies (the token is in the query), and `*` keeps browsers from sending any. A preflight (the SDK sends
 * `X-Localess-Agent` and a JSON content type) is answered here, before routing. The cookie-authenticated App API and the
 * Management API get no CORS headers.
 */
export function registerCdnCors(fastify: FastifyInstance): void {
  fastify.addHook('onRequest', async (request, reply) => {
    if (!isCdnApiUrl(request.url)) return;
    void reply.header('access-control-allow-origin', '*');
    if (request.method !== 'OPTIONS' || !request.headers['access-control-request-method']) return;
    const headers = request.headers['access-control-request-headers'];
    void reply.header('access-control-allow-methods', 'GET, HEAD').header('access-control-max-age', String(PREFLIGHT_MAX_AGE));
    if (headers) void reply.header('access-control-allow-headers', headers).header('vary', 'Access-Control-Request-Headers');
    return reply.code(204).send();
  });
}
