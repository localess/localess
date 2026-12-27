import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/*
 * Serves the Angular build from the same port as the API, reproducing what Firebase Hosting did
 * (see the `hosting` block of the former firebase.json): security headers on every non-API response, immutable caching for hashed bundles, no-cache for the service worker.
 * The SPA fallback to index.html lives in `SpaFallbackFilter`.
 */

/**
 * `script-src` allows the bundles ('self') and, by hash, the inline scripts of the built index.html (the build's
 * stylesheet loader turns `media="print"` into `all` from one). The hashes are read from the build at startup, so a new
 * Angular release that changes that script needs no change here. No 'unsafe-inline' for scripts.
 */
export function contentSecurityPolicy(scriptHashes: readonly string[]): string {
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes.map(hash => `'${hash}'`)].join(' '),
    // Angular puts component styles in <style> elements and `style` attributes: they need 'unsafe-inline'.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    // Uploads from a link and Unsplash imports are downloaded by the browser, from any https site (the release check
    // on api.github.com included).
    "connect-src 'self' https:",
    // The Visual Editor shows the customer's site, local development servers included.
    "frame-src 'self' https: http://localhost:* http://127.0.0.1:*",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const SRC_ATTRIBUTE = /\ssrc\s*=/i;
// The types a browser runs, or checks against script-src (an import map); any other (JSON data) needs no hash.
const TYPE_ATTRIBUTE = /\stype\s*=\s*["']?([^"'\s>]+)/i;
const SCRIPT_TYPES = new Set(['', 'module', 'importmap', 'text/javascript', 'application/javascript']);

/** `sha256-<base64>` of each inline script in an HTML page, as a browser computes it (the text between the tags). */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>();
  for (const [, attributes, body] of html.matchAll(INLINE_SCRIPT)) {
    if (SRC_ATTRIBUTE.test(attributes) || !body) continue;
    const type = TYPE_ATTRIBUTE.exec(attributes)?.[1]?.toLowerCase() ?? '';
    if (!SCRIPT_TYPES.has(type)) continue;
    hashes.add(`sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}`);
  }
  return [...hashes];
}

async function readIndexHtml(root: string): Promise<string> {
  try {
    return await readFile(join(root, 'index.html'), 'utf8');
  } catch {
    return '';
  }
}

function securityHeaders(csp: string): Record<string, string> {
  return {
    'content-security-policy': csp,
    'x-frame-options': 'SAMEORIGIN',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  };
}

// Angular output hashing: `main.<16+ hex>.js`, `styles.<hex>.css`, `chunk-<HASH>.js`.
const HASHED_ASSET = /[.-][0-9A-Za-z]{8,}\.(css|js)$/;
const NO_CACHE = /^\/(ngsw-worker\.js|ngsw\.json|index\.html)$/;

export function isApiPath(url: string): boolean {
  return url === '/api' || url.startsWith('/api/') || url.startsWith('/api?');
}

function cacheControlFor(pathname: string): string | undefined {
  if (NO_CACHE.test(pathname)) return 'no-cache';
  if (HASHED_ASSET.test(pathname)) return 'public,max-age=31536000,immutable';
  return undefined;
}

export async function registerStaticSite(fastify: FastifyInstance, root: string): Promise<void> {
  const headers = securityHeaders(contentSecurityPolicy(inlineScriptHashes(await readIndexHtml(root))));
  fastify.addHook('onSend', async (request, reply) => {
    if (isApiPath(request.url)) return;
    for (const [name, value] of Object.entries(headers)) {
      reply.header(name, value);
    }
  });

  await fastify.register(fastifyStatic, {
    root,
    wildcard: false,
    index: false,
    // Cache-Control is decided per file below, not by @fastify/static.
    cacheControl: false,
    setHeaders: (res, filePath) => {
      const cacheControl = cacheControlFor(
        '/' +
          filePath
            .slice(root.length + 1)
            .split('\\')
            .join('/'),
      );
      if (cacheControl) void res.header('cache-control', cacheControl);
    },
  });
}
