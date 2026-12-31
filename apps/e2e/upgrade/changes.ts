import type { Difference } from './compare.ts';
import { isBefore } from './versions.ts';

/**
 * A difference an upgrade makes on purpose; any other one fails the test. Write it into the upgrade notes too
 * (docs/deployment/updates.md): whoever upgrades has to know.
 */
export interface ExpectedChange {
  /** The release that brings it: expected when upgrading from an older one, and then it has to be there. Without one: every upgrade may make it. */
  release?: string;
  why: string;
  matches: (difference: Difference) => boolean;
}

export const EXPECTED: ExpectedChange[] = [
  {
    why: 'the App API answers more: the web app comes with the server, so nobody else reads it',
    matches: it => it.kind === 'added' && it.path.startsWith('app/'),
  },
  {
    why: 'the OpenAPI document names the version',
    matches: it => it.path === 'management/open-api/body/info/version',
  },
  {
    release: '5.2.0',
    why: 'translators become viewers',
    matches: it =>
      it.path.includes('/translator@') && ((it.before === 'translator' && it.after === 'viewer') || it.path.endsWith('/updatedAt')),
  },
  {
    release: '5.2.0',
    why: "a space's tokens are for its space admins, no longer for developers",
    matches: it => /^users\/developer@[^/]+\/\w+\/tokens$/.test(it.path) && it.before === 200 && it.after === 403,
  },
  {
    release: '5.2.0',
    why: 'a space someone has no role in is not found, instead of refused',
    matches: it => /^users\/none@/.test(it.path) && it.before === 403 && it.after === 404,
  },
  {
    release: '5.4.0',
    why: 'the full slug of a preview URL is {slug}, no longer {fullSlug}',
    matches: it =>
      /\/environments\/.*url$/.test(it.path) &&
      it.before === 'https://www.example.com/{fullSlug}?lang={locale}' &&
      it.after === 'https://www.example.com/{slug}?lang={locale}',
  },
];

/** What differs, split into what `EXPECTED` has a reason for and what it has not. */
export function sort(found: Difference[], from: string, expected = EXPECTED) {
  const active = expected.filter(it => !it.release || isBefore(from, it.release));
  const reasonFor = (difference: Difference) => active.find(it => it.matches(difference))?.why;
  return {
    expected: found.flatMap(it => {
      const why = reasonFor(it);
      return why ? [{ ...it, why }] : [];
    }),
    unexpected: found.filter(it => !reasonFor(it)),
    /** Changes a release brings that were not there: the entry, the data or the upgrade is wrong. */
    unseen: active.filter(it => it.release && !found.some(difference => it.matches(difference))),
  };
}
