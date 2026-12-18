/**
 * Refuses a key no driver may see: empty, or with a part that is empty, `.` or `..` (so also a leading or double `/`), a
 * backslash or a NUL. A key then names the same object in a folder and in a bucket, and never leaves either.
 */
export function checkStorageKey(key: string): string {
  if (/[\\\0]/.test(key) || key.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid storage key '${key}'`);
  }
  return key;
}

/**
 * A prefix is a folder and ends with `/`: without it, deleting `spaces/a` in a bucket would also delete `spaces/ab/…`.
 * Returns the prefix, slash included.
 */
export function checkStoragePrefix(prefix: string): string {
  if (!prefix.endsWith('/')) throw new Error(`Invalid storage prefix '${prefix}': it must end with '/'`);
  checkStorageKey(prefix.slice(0, -1));
  return prefix;
}
