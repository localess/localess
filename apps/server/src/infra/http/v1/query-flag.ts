import { CACHE_BAD_REQUEST_MAX_AGE, publicCache } from './cache-control.js';
import { V1Error } from './v1-error.js';

/** What every on/off query parameter of the CDN API accepts, for the 400 it answers otherwise. */
export const FLAG_VALUES = 'true or false, or no value';

/**
 * An on/off query parameter (`resolveReference`, `resolveLink`, `resolveAsset`, `excludeChildren`, `thumbnail`), one rule
 * for all of them:
 * - absent or `false`: off;
 * - bare (`?thumbnail`, parsed to the empty string) or `true`: on;
 * - anything else (`1`, `TRUE`, repeated): `undefined`, which callers answer with a 400.
 *
 * Until 5.0.0 the `resolve*` flags and `excludeChildren` were on only for `true` (a bare flag did nothing) and
 * `thumbnail` for any value (`thumbnail=false` too). Never test a raw value for truthiness: a bare flag is `''`.
 */
export function parseQueryFlag(value: unknown): boolean | undefined {
  if (value === undefined || value === 'false') return false;
  if (value === '' || value === 'true') return true;
  return undefined;
}

/** `names` of `query` as booleans, or a 400 (cached like the other malformed requests) naming the first invalid one. */
export function readQueryFlags<K extends string>(query: Record<string, unknown>, names: readonly K[]): Record<K, boolean> {
  const flags = {} as Record<K, boolean>;
  for (const name of names) {
    const value = parseQueryFlag(query[name]);
    if (value === undefined) {
      throw new V1Error(400, 'invalid-argument', `Invalid '${name}'.`, {
        details: `${name} must be ${FLAG_VALUES}`,
        cacheControl: publicCache(CACHE_BAD_REQUEST_MAX_AGE),
      });
    }
    flags[name] = value;
  }
  return flags;
}
