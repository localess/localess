import type { FastifyReply } from 'fastify';

import {
  CACHE_BAD_REQUEST_MAX_AGE,
  CACHE_MAX_AGE,
  CACHE_REDIRECT_MAX_AGE_DEFAULT,
  CACHE_SHARE_MAX_AGE,
  publicCache,
} from './cache-control.js';
import { isValidId } from './id-param.js';
import { V1Error } from './v1-error.js';
import { sendV1Error } from './v1-response.js';

/*
 * Request plumbing shared by every CDN API (/api/cdn/v1) and Management API (/api/management/v1) controller (was the `CDN`, dev-tools and manage Express
 * routers in functions/src/v1).
 */

export type Params = Record<string, string>;
export type Query = Record<string, string | undefined>;

export const CONTENT_CACHE = publicCache(CACHE_MAX_AGE, CACHE_SHARE_MAX_AGE);

/** What `?version=` takes on the CDN API and the Management translations read; absent means published. */
export const CONTENT_VERSIONS = ['published', 'draft'] as const;
export type ContentVersion = (typeof CONTENT_VERSIONS)[number];

export const isContentVersion = (version: unknown): version is ContentVersion => CONTENT_VERSIONS.includes(version as ContentVersion);

/** `?version=draft` reads drafts; `published` or none reads published content (any other value is refused first). */
export const isDraft = (version: unknown): boolean => version === 'draft';

/**
 * 400 for a `version` other than `published` or `draft` (an empty value, a typo, a repeated parameter): it used to
 * read published content without a word, so `version=Draft` served the wrong version.
 */
export function assertValidVersion(version: unknown, cacheControl = publicCache(CACHE_BAD_REQUEST_MAX_AGE)): void {
  if (version === undefined || isContentVersion(version)) return;
  throw new V1Error(400, 'invalid-argument', 'Unsupported version', {
    details: `version must be one of: ${CONTENT_VERSIONS.join(', ')}`,
    cacheControl,
  });
}

/** Same rule as functions `identifySpaceLocale`: unknown or missing locales use the default locale. */
export function identifySpaceLocale(space: { spaceLocales: { localeId: string }[]; defaultLocaleId: string }, locale: unknown): string {
  if (typeof locale === 'string' && space.spaceLocales.some(it => it.localeId === locale)) return locale;
  return space.defaultLocaleId;
}

/** Route params naming a stored object; validated before anything else runs (was `validateIdParams`). */
export function validIdParams(reply: FastifyReply, params: Params): boolean {
  for (const name of ['spaceId', 'contentId', 'assetId']) {
    if (name in params && !isValidId(params[name])) {
      sendV1Error(reply, 400, 'invalid-argument', `Invalid '${name}'.`, { cacheControl: publicCache(CACHE_BAD_REQUEST_MAX_AGE) });
      return false;
    }
  }
  return true;
}

/** `validIdParams` for guards: throws the same 400 instead of answering it (`cacheControl` for the Management API's no-store). */
export function assertValidIdParams(params: Params, cacheControl = publicCache(CACHE_BAD_REQUEST_MAX_AGE)): void {
  for (const name of ['spaceId', 'contentId', 'assetId']) {
    if (name in params && !isValidId(params[name])) throw new V1Error(400, 'invalid-argument', `Invalid '${name}'.`, { cacheControl });
  }
}

/** The `cv` cache-busting redirect; a token may set its TTL (`cacheTtl: 0` disables caching). */
export function redirectToVersion(reply: FastifyReply, url: string, token: { cacheTtl: number | null }): void {
  const ttl = token.cacheTtl ?? undefined;
  void reply.header('cache-control', ttl === 0 ? 'no-cache' : publicCache(ttl ?? CACHE_REDIRECT_MAX_AGE_DEFAULT)).redirect(url, 302);
}

/** Whether the request's `cv` is missing or stale, so it must be redirected to the current version. */
export const needsRedirect = (cv: string | undefined, version: number): boolean => cv === undefined || cv !== String(version);

/**
 * A 200 JSON answer, cached like content. `contentLanguage` names the locale served (the requested one, or the default
 * locale it fell back to): the `Content-Language` header, CORS-safelisted, so a site's script can read it.
 */
export function sendJson(reply: FastifyReply, body: unknown, contentLanguage?: string): void {
  if (contentLanguage) void reply.header('content-language', contentLanguage);
  void reply.header('cache-control', CONTENT_CACHE).type('application/json; charset=utf-8').send(JSON.stringify(body));
}

/** 400 for a query parameter outside `values` (absent is fine); cached like the other malformed requests. */
export function assertOneOf<T extends string>(name: string, value: unknown, values: readonly T[]): asserts value is T | undefined {
  if (value === undefined || values.includes(value as T)) return;
  throw new V1Error(400, 'invalid-argument', `Invalid '${name}'.`, {
    details: `${name} must be one of: ${values.join(', ')}`,
    cacheControl: publicCache(CACHE_BAD_REQUEST_MAX_AGE),
  });
}

/** Answers 404 (cached like content) when the space doesn't exist; narrows `space` when it does. */
export function requireV1Space<T>(reply: FastifyReply, space: T | undefined, cacheControl = CONTENT_CACHE): space is T {
  if (!space) sendV1Error(reply, 404, 'not-found', 'Not found', { cacheControl });
  return space !== undefined;
}
