import { isDeepStrictEqual } from 'node:util';

/** One difference between what the old and the new version answer, `path` as in `users/editor@…/role`. */
export interface Difference {
  path: string;
  kind: 'changed' | 'missing' | 'added';
  before?: unknown;
  after?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** What differs. A list is compared place by place; `undefined` is a missing field. */
export function differences(before: unknown, after: unknown, path = ''): Difference[] {
  if (isDeepStrictEqual(before, after)) return [];
  if (!isObject(before) || !isObject(after) || Array.isArray(before) !== Array.isArray(after)) {
    return [{ path, kind: 'changed', before, after }];
  }
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => {
    const at = path ? `${path}/${key}` : key;
    if (after[key] === undefined && before[key] !== undefined) return [{ path: at, kind: 'missing' as const, before: before[key] }];
    if (before[key] === undefined && after[key] !== undefined) return [{ path: at, kind: 'added' as const, after: after[key] }];
    return differences(before[key], after[key], at);
  });
}
