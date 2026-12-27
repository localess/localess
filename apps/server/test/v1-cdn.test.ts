import { gunzipSync } from 'node:zlib';

import { TokenType } from '@localess/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { tokens, translationSnapshots } from '../src/infra/database/schema.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { C, contentName, EMPTY_SPACE, S1, S2 } from './ids.js';
import {
  seedContent,
  seedSpace,
  seedTranslations,
  TOKEN_DRAFT,
  TOKEN_MANAGEMENT,
  TOKEN_NO_CACHE,
  TOKEN_PUBLIC,
  TOKEN_READ,
  tokenRow,
} from './seed.js';
import { createTestApp, insertSpace, setImport, TestApp } from './test-app.js';

/**
 * The public delivery API against real rows. The cases ported from functions/src/v1/*.test.ts keep
 * their names; the rest pin behaviour the Express app had but never tested.
 */
describe('v1 CDN API', () => {
  let t: TestApp;

  const EMPTY_TOKEN = newApiToken(TokenType.PUBLIC);

  beforeAll(async () => {
    t = await createTestApp();
    await seedSpace(t);
    await seedContent(t);
    await seedTranslations(t);
    // A second space with nothing published, and its own token.
    await insertSpace(t.db, {
      id: EMPTY_SPACE,
      name: 'Empty',
      locales: [{ id: 'en', name: 'English' }],
      defaultLocale: { id: 'en', name: 'English' },
    });
    await t.db.insert(tokens).values(tokenRow(EMPTY_SPACE, TokenType.PUBLIC, EMPTY_TOKEN, 'read'));
  });

  afterAll(() => t?.close());

  const get = (url: string, headers: Record<string, string> = {}) => t.request({ method: 'GET', url, headers });

  describe('token authentication', () => {
    it('answers a missing, malformed or unknown token with the same 401 body', async () => {
      for (const url of [
        `/api/cdn/v1/spaces/${S1}/translations/en`,
        `/api/cdn/v1/spaces/${S1}/translations/en?token=short`,
        `/api/cdn/v1/spaces/${S1}/translations/en?token=ZZZZZZZZZZZZZZZZZZZZ`,
        `/api/cdn/v1/spaces/${S1}/translations/en?token=${newApiToken(TokenType.PUBLIC)}`,
        `/api/cdn/v1/spaces/${S1}/translations/en?token=${TOKEN_PUBLIC.slice(0, -1)}${TOKEN_PUBLIC.endsWith('A') ? 'B' : 'A'}`,
      ]) {
        const response = await get(url);
        expect(response.statusCode).toBe(401);
        expect(response.body).toBe('{"message":"Missing or invalid API token","status":"UNAUTHENTICATED"}');
      }
    });

    it('does not accept a token from another space', async () => {
      expect((await get(`/api/cdn/v1/spaces/${EMPTY_SPACE}/links?token=${TOKEN_PUBLIC}`)).statusCode).toBe(401);
      expect((await get(`/api/cdn/v1/spaces/${S1}/links?token=${EMPTY_TOKEN}`)).statusCode).toBe(401);
    });

    it('refuses a management token in the URL before any lookup, saying where it goes', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_MANAGEMENT}`);
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        details: { hint: 'Management tokens go in the Authorization header on /api/management/v1.' },
        message: 'Missing or invalid API token',
        status: 'UNAUTHENTICATED',
      });
    });

    it('reads published with a preview token too (preview includes public)', async () => {
      expect((await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_READ}`)).statusCode).toBe(302);
    });

    it('names the required token types in a 403', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_PUBLIC}&version=draft`);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        details: {
          requiredTypes: ['preview'],
          reason: 'This request asks for `version=draft`, which requires a preview token.',
          hint: 'Use a token of one of the required types.',
        },
        message: 'Token type not allowed for this request',
        status: 'PERMISSION_DENIED',
      });
    });

    it('requires a preview token for `version=draft` only', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_PUBLIC}&version=draft`);
      expect(response.statusCode).toBe(403);
      expect(response.json().details.reason).toMatch(/preview token/);
      expect((await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_DRAFT}&version=draft`)).statusCode).toBe(302);
      // Management tokens never read the CDN.
      expect((await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_MANAGEMENT}&version=draft`)).statusCode).toBe(401);
    });

    it('serves `version=published` to a public token, on every route', async () => {
      for (const path of [`contents/${C.home}`, 'contents/slugs/home', 'translations/en', 'links']) {
        const response = await get(`/api/cdn/v1/spaces/${S1}/${path}?token=${TOKEN_PUBLIC}&version=published`);
        expect(response.statusCode, path).toBe(302);
        // The redirect keeps the parameter: the URL asked for stays the cache key.
        expect(response.headers.location, path).toMatch(/&version=published&/);
      }
      const body = (await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?cv=7&token=${TOKEN_PUBLIC}&version=published`)).json();
      expect(body.data.title).toBe('Home');
    });

    it.each([
      ['an unknown value', 'latest'],
      ['an empty value', ''],
      ['another case', 'Draft'],
    ])('answers %s of `version` with 400, whatever the token, before looking it up', async (_name, version) => {
      for (const token of [TOKEN_PUBLIC, TOKEN_DRAFT, 'not-a-token']) {
        for (const path of [`contents/${C.home}`, 'contents/slugs/home', 'translations/en', 'links']) {
          const response = await get(`/api/cdn/v1/spaces/${S1}/${path}?token=${token}&version=${version}`);
          expect(response.statusCode, `${path} ${token}`).toBe(400);
          expect(response.json()).toEqual({
            message: 'Unsupported version',
            status: 'INVALID_ARGUMENT',
            details: 'version must be one of: published, draft',
          });
          expect(response.headers['cache-control']).toBe('public, max-age=3600, s-maxage=3600');
        }
      }
    });

    it('answers a repeated `version` with 400', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_DRAFT}&version=draft&version=published`);
      expect(response.statusCode).toBe(400);
    });
  });

  describe('v1 route id validation (ported)', () => {
    it.each([
      ['content id with an encoded slash (draft path)', `/api/cdn/v1/spaces/S1/contents/X%2Fdraft?locale=en&cv=1&token=${TOKEN_READ}`],
      ['content id containing a dot', '/api/cdn/v1/spaces/S1/contents/a.json?cv=1'],
      ['space id with an encoded slash', '/api/cdn/v1/spaces/S1%2Fcontents%2FX/contents/C1'],
      ['asset id with an encoded slash', '/api/cdn/v1/spaces/S1/assets/A1%2Fx'],
      ['asset id on /original', '/api/cdn/v1/spaces/S1/assets/A1%2Fx/original'],
      ['space id on the translations route', '/api/cdn/v1/spaces/S1%2Fx/translations/en'],
    ])('rejects a %s with 400', async (_name, url) => {
      const response = await get(url);
      expect(response.statusCode).toBe(400);
      expect(response.headers['cache-control']).toBe('public, max-age=3600, s-maxage=3600');
    });

    it('lets a well-formed id through to the permission check', async () => {
      expect((await get(`/api/cdn/v1/spaces/${S2}/contents/C1`)).statusCode).toBe(401);
    });

    it('answers 404 for a well-formed id that is neither a space UUID nor an imported Firestore id', async () => {
      const response = await get(`/api/cdn/v1/spaces/NoSuchFirestoreId/contents/${C.home}?token=${TOKEN_READ}`);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ message: 'Not found', status: 'NOT_FOUND' });
    });
  });

  describe('cv redirects (ported)', () => {
    it('keeps a decoded value that contains & and = inside its own parameter', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_READ}&parentSlug=x%26token%3Dinjected`);
      expect(response.statusCode).toBe(302);
      const location = new URL(response.headers.location as string, 'https://cms.example.com');
      expect(location.searchParams.getAll('token')).toEqual([TOKEN_READ]);
      expect(location.searchParams.get('parentSlug')).toBe('x&token=injected');
    });

    it('leaves ordinary values unchanged', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/translations/en?token=${TOKEN_READ}`);
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(`/api/cdn/v1/spaces/${S1}/translations/en?cv=3&token=${TOKEN_READ}`);
      expect(response.headers['cache-control']).toBe('public, max-age=60, s-maxage=60');
    });

    it('also redirects a stale cv, and honours the token cacheTtl', async () => {
      const stale = await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_DRAFT}&cv=1&locale=de&resolveLink=true`);
      expect(stale.headers.location).toBe(
        `/api/cdn/v1/spaces/${S1}/contents/${C.home}?cv=7&locale=de&token=${TOKEN_DRAFT}&resolveLink=true`,
      );
      expect(stale.headers['cache-control']).toBe('public, max-age=30, s-maxage=30');

      const noCache = await get(
        `/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_NO_CACHE}&parentSlug=blog&excludeChildren=true&kind=document`,
      );
      expect(noCache.headers.location).toMatch(
        new RegExp(`^/api/cdn/v1/spaces/${S1}/links\\?cv=\\d+&parentSlug=blog&excludeChildren=true&kind=document&token=${TOKEN_NO_CACHE}$`),
      );
      expect(noCache.headers['cache-control']).toBe('no-cache');
    });
  });

  describe('translations', () => {
    const translations = (query: string) => get(`/api/cdn/v1/spaces/${S1}/translations/${query}&cv=3&token=${TOKEN_READ}`);

    it('serves the published locale file, cached for a week', async () => {
      const response = await translations('de?x=1');
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(response.headers['cache-control']).toBe('public, max-age=604800, s-maxage=604800');
      expect(response.json()).toEqual({ farewell: 'Bye', greeting: 'Hallo' });
      expect(response.headers['content-language']).toBe('de');
    });

    it('serves the fallback locale for an unknown locale, and names it in Content-Language', async () => {
      const response = await translations('fr?x=1');
      expect(response.json()).toEqual({ farewell: 'Bye', greeting: 'Hello' });
      expect(response.headers['content-language']).toBe('en');
    });

    it('names the fallback locale in Content-Language for a space locale never published', async () => {
      const spaceId = newUuid();
      const token = newApiToken(TokenType.PUBLIC);
      await insertSpace(t.db, {
        id: spaceId,
        name: 'Italian added later',
        locales: [
          { id: 'en', name: 'English' },
          { id: 'it', name: 'Italian' },
        ],
        defaultLocale: { id: 'en', name: 'English' },
      });
      await t.db.insert(tokens).values(tokenRow(spaceId, TokenType.PUBLIC, token, 'read'));
      await t.db
        .insert(translationSnapshots)
        .values({ spaceId, version: 'published', locale: 'en', data: { greeting: 'Hello' }, builtAt: new Date(5) });
      const response = await get(`/api/cdn/v1/spaces/${spaceId}/translations/it?cv=5&token=${token}`);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ greeting: 'Hello' });
      expect(response.headers['content-language']).toBe('en');
    });

    it('names the locale of a draft in Content-Language', async () => {
      const redirect = await get(`/api/cdn/v1/spaces/${S1}/translations/de?version=draft&token=${TOKEN_READ}`);
      expect((await get(redirect.headers.location as string)).headers['content-language']).toBe('de');
    });

    it('builds drafts from the live rows, filling gaps from the fallback locale', async () => {
      // A draft answers to the time it was built, not to the published cv.
      const redirect = await get(`/api/cdn/v1/spaces/${S1}/translations/de?version=draft&token=${TOKEN_READ}`);
      const response = await get(redirect.headers.location as string);
      expect(response.json()).toEqual({ farewell: 'Bye', greeting: 'Hallo', 'new.key': 'New (draft only)' });
      expect(Object.keys(response.json())).toEqual(['farewell', 'greeting', 'new.key']);
    });

    it('answers 404 when nothing was published', async () => {
      const response = await get(`/api/cdn/v1/spaces/${EMPTY_SPACE}/translations/en?cv=1&token=${EMPTY_TOKEN}`);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        message: 'Translations not found',
        status: 'NOT_FOUND',
        details: 'This space has not published its translations yet.',
      });
    });
  });

  /** The response at the URL the redirect names. */
  const follow = async (url: string) => {
    const redirect = await get(url);
    expect(redirect.statusCode, redirect.body).toBe(302);
    return get(redirect.headers.location as string);
  };

  describe('content by id', () => {
    const content = (id: string, query = '') => get(`/api/cdn/v1/spaces/${S1}/contents/${id}?cv=7&token=${TOKEN_DRAFT}${query}`);
    const draft = (id: string, query = '') => follow(`/api/cdn/v1/spaces/${S1}/contents/${id}?token=${TOKEN_DRAFT}&version=draft${query}`);

    it('serves the published snapshot without the internal id arrays', async () => {
      const response = await content(C.home, '&locale=de');
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('public, max-age=604800, s-maxage=604800');
      const body = response.json();
      expect(body).toMatchObject({ id: C.home, locale: 'de', fullSlug: 'home', data: { title: 'Startseite' } });
      expect(body).not.toHaveProperty('assets');
      expect(body).not.toHaveProperty('links');
      expect(body).not.toHaveProperty('references');
    });

    it('uses the fallback locale when the locale is unknown or was not published, and names it in Content-Language', async () => {
      const unknown = await content(C.home, '&locale=fr');
      expect(unknown.json()).toMatchObject({ locale: 'en', data: { title: 'Home' } });
      expect(unknown.headers['content-language']).toBe('en');
      const unpublished = await content(C.post1, '&locale=de');
      expect(unpublished.json()).toMatchObject({ locale: 'en', data: { title: 'Post 1' } });
      expect(unpublished.headers['content-language']).toBe('en');
      expect((await content(C.home, '&locale=de')).headers['content-language']).toBe('de');
    });

    it('answers a never-published document with a 404 cached for ten minutes', async () => {
      const response = await content(C.post2);
      expect(response.statusCode).toBe(404);
      expect(response.headers['cache-control']).toBe('public, max-age=600, s-maxage=600');
      expect(response.json()).toEqual({
        message: 'Content not found',
        status: 'NOT_FOUND',
        details:
          'This document has no published version (or does not exist). Publish it, or read version=draft with a preview token. ' +
          'This answer is cached for 10 minutes.',
      });
    });

    it('answers a draft read of an id that is no document with a 404 saying so', async () => {
      const response = await content(C.blog, '&version=draft');
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ message: 'Content not found', status: 'NOT_FOUND', details: 'This document does not exist.' });
    });

    it('builds drafts from the current data, per locale', async () => {
      expect((await draft(C.post2, '&locale=de')).json()).toMatchObject({
        id: C.post2,
        locale: 'de',
        data: { _id: 'post2-root', _schema: 'page', title: 'Beitrag 2' },
      });
      const home = (await draft(C.home)).json();
      expect(home.data.title).toBe('Home (draft)');
      expect(home).not.toHaveProperty('publishedAt');
    });

    it('serves the published snapshot for `version=published`', async () => {
      expect((await content(C.home, '&version=published')).json().data.title).toBe('Home');
    });

    it('resolves links (skipping deleted targets), assets and references on request', async () => {
      const body = (await content(C.home, '&resolveLink=true&resolveAsset=true&resolveReference=true')).json();
      expect(body.links).toEqual({
        [C.post1]: expect.objectContaining({
          id: C.post1,
          kind: 'document',
          fullSlug: 'blog/post-1',
          publishedAt: '2026-01-01T00:00:00.000Z',
        }),
        [C.blog]: expect.objectContaining({ id: C.blog, kind: 'folder', fullSlug: 'blog' }),
      });
      expect(body.references[C.post1]).toMatchObject({ id: C.post1, locale: 'en', data: { title: 'Post 1' } });
      expect(body.references[C.post1]).not.toHaveProperty('assets');
      // The asset row is seeded by the asset tests; here it doesn't exist, so it is skipped.
      expect(body.assets).toEqual({});
    });

    it('reads a resolve flag given bare or as true, and not as false', async () => {
      expect(Object.keys((await content(C.home, '&resolveLink')).json().links).length).toBeGreaterThan(0);
      expect(Object.keys((await content(C.home, '&resolveLink=true')).json().links).length).toBeGreaterThan(0);
      expect((await content(C.home, '&resolveLink=false')).json()).not.toHaveProperty('links');
      expect((await content(C.home, '&resolveReference&resolveAsset')).json()).toHaveProperty('references');
    });

    it('answers a map asked for with nothing to resolve as an empty one, and leaves out one not asked for', async () => {
      for (const version of ['published', 'draft']) {
        const read = version === 'draft' ? draft : content;
        const all = (await read(C.post1, '&resolveLink=true&resolveAsset=true&resolveReference=true')).json();
        expect(all, version).toMatchObject({ links: {}, assets: {}, references: {} });
        const none = (await read(C.post1)).json();
        for (const map of ['links', 'assets', 'references']) expect(none, version).not.toHaveProperty(map);
      }
    });

    it('redirects a bare flag as =true and drops a false one, so each spelling shares a cache entry', async () => {
      const response = await get(
        `/api/cdn/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_DRAFT}&resolveLink&resolveAsset=false&resolveReference=true`,
      );
      expect(response.headers.location).toBe(
        `/api/cdn/v1/spaces/${S1}/contents/${C.home}?cv=7&token=${TOKEN_DRAFT}&resolveReference=true&resolveLink=true`,
      );
    });

    it.each([['1'], ['yes'], ['TRUE']])('answers resolveLink=%s with a cached 400, by id and by slug', async value => {
      for (const path of [`contents/${C.home}`, 'contents/slugs/home']) {
        const response = await get(`/api/cdn/v1/spaces/${S1}/${path}?cv=7&token=${TOKEN_DRAFT}&resolveLink=${value}`);
        expect(response.statusCode, path).toBe(400);
        expect(response.json()).toEqual({
          message: "Invalid 'resolveLink'.",
          status: 'INVALID_ARGUMENT',
          details: 'resolveLink must be true or false, or no value',
        });
        expect(response.headers['cache-control']).toBe('public, max-age=3600, s-maxage=3600');
      }
      const repeated = await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?cv=7&token=${TOKEN_DRAFT}&resolveAsset&resolveAsset`);
      expect(repeated.json().message).toBe("Invalid 'resolveAsset'.");
    });

    it('resolves no link to a document that was never published, for a public token', async () => {
      const body = (await get(`/api/cdn/v1/spaces/${S1}/contents/${C.home}?cv=7&token=${TOKEN_PUBLIC}&resolveLink=true`)).json();
      // home links to post-1 (published), post-2 (never published), the blog folder and a deleted id.
      expect(Object.keys(body.links).map(contentName).sort()).toEqual(['blog', 'post1']);
      expect(JSON.stringify(body)).not.toContain('post-2');
    });

    it('resolves every link target of a draft, unpublished ones included', async () => {
      const body = (await draft(C.home, '&resolveLink=true')).json();
      expect(Object.keys(body.links).map(contentName).sort()).toEqual(['blog', 'post1', 'post2']);
      expect(body.links[C.post2]).toMatchObject({ id: C.post2, kind: 'document', fullSlug: 'blog/post-2' });
      expect(body.links[C.post2]).not.toHaveProperty('publishedAt');
    });

    it('answers unknown content with the not-found body', async () => {
      expect((await content('nope')).statusCode).toBe(404);
    });
  });

  describe('old Firebase ids', () => {
    it('are not accepted for documents, nor for the space outside asset routes', async () => {
      await setImport(t.db, S1, { legacyId: 'FirestoreSpace' });
      expect((await get(`/api/cdn/v1/spaces/FirestoreSpace/contents/${C.home}?cv=7&token=${TOKEN_DRAFT}`)).statusCode).toBe(404);
      expect((await get(`/api/cdn/v1/spaces/${S1}/contents/FirestoreHome?cv=7&token=${TOKEN_DRAFT}`)).statusCode).toBe(404);
      await setImport(t.db, S1, null);
    });
  });

  describe('content by slug', () => {
    it('finds a document by its full slug', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/contents/slugs/blog/post-1?cv=7&token=${TOKEN_READ}`);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: C.post1, fullSlug: 'blog/post-1' });
    });

    it('redirects with each segment encoded', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/contents/slugs/blog/post-1?token=${TOKEN_READ}&locale=de`);
      expect(response.headers.location).toBe(`/api/cdn/v1/spaces/${S1}/contents/slugs/blog/post-1?cv=7&locale=de&token=${TOKEN_READ}`);
    });

    it('finds a document by a path of several segments, and not under a sibling folder sharing a prefix', async () => {
      const draft = await follow(`/api/cdn/v1/spaces/${S1}/contents/slugs/blog-archive/old?token=${TOKEN_DRAFT}&version=draft`);
      expect(draft.json()).toMatchObject({ id: C.old, fullSlug: 'blog-archive/old', parentSlug: 'blog-archive' });
      expect((await get(`/api/cdn/v1/spaces/${S1}/contents/slugs/blog/old?cv=7&token=${TOKEN_READ}`)).json()).toEqual({
        message: 'Slug not found',
        status: 'NOT_FOUND',
      });
    });

    it('answers an unknown slug with 404 Slug not found', async () => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/contents/slugs/missing/page?cv=7&token=${TOKEN_READ}`);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ message: 'Slug not found', status: 'NOT_FOUND' });
    });
  });

  describe('links', () => {
    const links = (query = '') => follow(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}${query}`);

    it('lists every folder and the published documents as metadata keyed by id', async () => {
      const body = (await links()).json();
      expect(Object.keys(body).map(contentName).sort()).toEqual(['archive', 'blog', 'home', 'post1']);
      expect(body[C.blog]).toEqual({
        id: C.blog,
        kind: 'folder',
        name: 'Blog',
        slug: 'blog',
        fullSlug: 'blog',
        parentSlug: '',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('selects a folder subtree by prefix, without sibling folders that share it', async () => {
      expect(
        Object.keys((await links('&parentSlug=blog')).json())
          .map(contentName)
          .sort(),
      ).toEqual(['post1']);
    });

    it('filters to direct children and by kind', async () => {
      expect(
        Object.keys((await links('&excludeChildren=true')).json())
          .map(contentName)
          .sort(),
      ).toEqual(['archive', 'blog', 'home']);
      expect(
        Object.keys((await links('&excludeChildren=true&kind=folder')).json())
          .map(contentName)
          .sort(),
      ).toEqual(['archive', 'blog']);
    });

    it('still filters by the upper-case kinds of 4.x SDKs, redirecting to the lower-case one', async () => {
      const first = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}&kind=FOLDER`);
      expect(first.statusCode).toBe(302);
      expect(first.headers.location).toContain('&kind=folder&');
      expect(first.headers.location).not.toContain('FOLDER');
      expect(
        Object.keys((await links('&kind=FOLDER')).json())
          .map(contentName)
          .sort(),
      ).toEqual(
        Object.keys((await links('&kind=folder')).json())
          .map(contentName)
          .sort(),
      );
    });

    it.each([['PAGE'], ['']])('answers kind=%s with a cached 400 instead of the unfiltered list', async kind => {
      const response = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}&kind=${kind}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        message: "Invalid 'kind'.",
        status: 'INVALID_ARGUMENT',
        details: 'kind must be one of: document, folder',
      });
      expect(response.headers['cache-control']).toBe('public, max-age=3600, s-maxage=3600');
    });

    it('reads excludeChildren bare, as true or false, and rejects other values', async () => {
      const keys = async (query: string) =>
        Object.keys((await links(query)).json())
          .map(contentName)
          .sort();
      expect(await keys('&excludeChildren')).toEqual(['archive', 'blog', 'home']);
      expect(await keys('&excludeChildren=false')).toEqual(await keys(''));
      const bare = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}&excludeChildren`);
      expect(bare.headers.location).toMatch(new RegExp(`^/api/cdn/v1/spaces/${S1}/links\\?cv=\\d+&excludeChildren=true&token=`));
      const invalid = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}&excludeChildren=1`);
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().message).toBe("Invalid 'excludeChildren'.");
    });
  });

  describe('HTTP behaviour', () => {
    it('gzips large JSON responses and marks them as varying on Accept-Encoding', async () => {
      const url = `/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_DRAFT}&version=draft`;
      const cv = new URL((await get(url)).headers.location as string, 'https://cms.example.com').searchParams.get('cv');
      const response = await t.request({ method: 'GET', url: `${url}&cv=${cv}`, headers: { 'accept-encoding': 'gzip' } });
      expect(response.headers['content-encoding']).toBe('gzip');
      expect(response.headers['vary']).toMatch(/accept-encoding/i);
      expect(Object.keys(JSON.parse(gunzipSync(response.rawPayload).toString()))).toHaveLength(6);
    });

    it('leaves bodies under the 1kb threshold uncompressed', async () => {
      const response = await t.request({ method: 'GET', url: `/api/cdn/v1/spaces/${S1}/links`, headers: { 'accept-encoding': 'gzip' } });
      expect(response.headers['content-encoding']).toBeUndefined();
    });

    it('allows cross-origin reads of the public API only: `*`, the same for every origin and none', async () => {
      const origin = { origin: 'https://www.customer.example' };
      // A shared cache keys on the URL only: what an SSR fetch (no Origin) primes must serve every site.
      const redirect = await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}`, origin);
      const versioned = redirect.headers.location as string;
      const responses = [
        redirect,
        await get(versioned, origin),
        await get(versioned),
        await get(versioned, { origin: 'https://shop.customer.example' }),
        await get(`/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_MANAGEMENT}`, origin),
      ];
      expect(responses.map(it => it.statusCode)).toEqual([302, 200, 200, 200, 401]);
      for (const response of responses) {
        expect(response.headers['access-control-allow-origin']).toBe('*');
        expect(response.headers['access-control-allow-credentials']).toBeUndefined();
        expect(String(response.headers['vary'] ?? '')).not.toMatch(/origin/i);
      }
      const app = await get('/api/auth/me', origin);
      expect(app.headers['access-control-allow-origin']).toBeUndefined();
    });

    it("answers the SDK's preflight (custom headers, JSON content type)", async () => {
      const response = await t.request({
        method: 'OPTIONS',
        url: `/api/cdn/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}`,
        headers: {
          origin: 'https://www.customer.example',
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'content-type,x-localess-agent,x-localess-agent-version',
        },
      });
      expect(response.statusCode).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('*');
      expect(response.headers['access-control-allow-methods']).toMatch(/GET/);
      expect(response.headers['access-control-allow-headers']).toBe('content-type,x-localess-agent,x-localess-agent-version');
      const app = await t.request({
        method: 'OPTIONS',
        url: '/api/auth/me',
        headers: { origin: 'https://www.customer.example', 'access-control-request-method': 'GET' },
      });
      expect(app.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('legacy /api/v1 path', () => {
    it('serves the same answers as /api/cdn/v1', async () => {
      for (const path of [`translations/de?cv=3&token=${TOKEN_READ}`, `contents/${C.home}?cv=7&token=${TOKEN_PUBLIC}`]) {
        const current = await get(`/api/cdn/v1/spaces/${S1}/${path}`);
        const legacy = await get(`/api/v1/spaces/${S1}/${path}`);
        expect(legacy.statusCode).toBe(200);
        expect(legacy.headers['cache-control']).toBe(current.headers['cache-control']);
        expect(legacy.body).toBe(current.body);
      }
    });

    it('keeps cv redirects on the path that was requested', async () => {
      const translations = await get(`/api/v1/spaces/${S1}/translations/en?token=${TOKEN_READ}`);
      expect(translations.headers.location).toBe(`/api/v1/spaces/${S1}/translations/en?cv=3&token=${TOKEN_READ}`);
      const links = await get(`/api/v1/spaces/${S1}/links?token=${TOKEN_PUBLIC}`);
      expect(links.headers.location).toMatch(new RegExp(`^/api/v1/spaces/${S1}/links\\?cv=\\d+&token=${TOKEN_PUBLIC}$`));
      const content = await get(`/api/v1/spaces/${S1}/contents/${C.home}?token=${TOKEN_PUBLIC}`);
      expect(content.headers.location).toMatch(new RegExp(`^/api/v1/spaces/${S1}/contents/${C.home}\\?cv=`));
    });

    it('checks tokens and allows cross-origin reads as the current path does', async () => {
      expect((await get(`/api/v1/spaces/${S1}/links?token=${TOKEN_MANAGEMENT}`)).statusCode).toBe(401);
      const api = await get(`/api/v1/spaces/${S1}/links?cv=7&token=${TOKEN_PUBLIC}`, { origin: 'https://www.customer.example' });
      expect(api.headers['access-control-allow-origin']).toBe('*');
      expect((await get(`/api/v1/spaces/${S1}/links?cv=7&token=${TOKEN_PUBLIC}`)).headers['access-control-allow-origin']).toBe('*');
    });
  });
});
