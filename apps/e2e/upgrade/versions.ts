import { execFileSync } from 'node:child_process';

/** The oldest release an installation can be upgraded from in one step (4.x and older ran on Firebase). */
export const OLDEST = '5.0.0';

const numbers = (version: string) => version.split('.').map(Number);

/** Whether `a` is an older release than `b` (`5.0.0`, no pre-releases). */
export function isBefore(a: string, b: string): boolean {
  const [left, right] = [numbers(a), numbers(b)];
  const at = left.findIndex((it, i) => it !== right[i]);
  return at >= 0 && left[at] < right[at];
}

/**
 * The releases that come before the code under test, newest first: the `v5.2.0` tags, without pre-releases, without the ones on
 * the commit itself (the build of a release is upgraded to from the one before it) and without newer ones (a fix for an older release).
 */
export function releasesBefore(tags: string[], onCommit: string[], version: string): string[] {
  return tags
    .filter(tag => /^v\d+\.\d+\.\d+$/.test(tag) && !onCommit.includes(tag))
    .map(tag => tag.slice(1))
    .filter(it => !isBefore(version, it) && !isBefore(it, OLDEST))
    .sort((a, b) => (isBefore(a, b) ? 1 : -1));
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);

export function releases(version: string): string[] {
  return releasesBefore(git('tag', '--list', 'v*'), git('tag', '--points-at', 'HEAD'), version);
}
