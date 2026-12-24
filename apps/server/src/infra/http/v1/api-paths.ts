import type { FastifyRequest } from 'fastify';

/*
 * Where the token APIs live. Each API is named before its version, so it can move to a v2 on its own and a proxy or CDN
 * rule matches one prefix: cache `/api/cdn/**`, never `/api/management/**`.
 */

/** The CDN API: read only, cacheable, `?token=` with a public or preview token. */
export const CDN_API = '/api/cdn/v1';

/**
 * The CDN API's path up to 4.x, still answered by the same controllers: asset URLs pasted into sites, emails and rich text
 * and every SDK released before 5.0.0 call it. Deprecated; new clients use {@link CDN_API}.
 */
export const CDN_API_LEGACY = '/api/v1';

/** The Management API: live, `Authorization: Bearer` with a management token. */
export const MANAGEMENT_API = '/api/management/v1';

/** The `@Controller` paths of a CDN API controller under `spaces/:spaceId`: the current one and the legacy alias. */
export const CDN_SPACE_ROUTES = [`${CDN_API.slice(1)}/spaces/:spaceId`, `${CDN_API_LEGACY.slice(1)}/spaces/:spaceId`];

/** The `@Controller` path of a Management API controller under `spaces/:spaceId`. */
export const MANAGEMENT_SPACE_ROUTE = `${MANAGEMENT_API.slice(1)}/spaces/:spaceId`;

export const isCdnApiUrl = (url: string | undefined): boolean =>
  !!url && (url.startsWith(`${CDN_API}/`) || url.startsWith(`${CDN_API_LEGACY}/`));

export const isManagementApiUrl = (url: string | undefined): boolean => !!url && url.startsWith(`${MANAGEMENT_API}/`);

/** The CDN prefix a request came in on: `cv` and canonical-size redirects stay on it, so each path caches on its own. */
export const cdnBase = (request: FastifyRequest): string => (request.url.startsWith(`${CDN_API_LEGACY}/`) ? CDN_API_LEGACY : CDN_API);
