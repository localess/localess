export type Version = {
  version: string;
  gitCommitSha: string;
  buildDate: string;
};

/** The release a version is, or leads to: `5.0.0` for `5.0.0` and `5.0.0-dev.20261217160258`. */
export function releaseOf(version: string): string {
  return version.split('-')[0];
}

/**
 * The version in a few characters, for the sidebar: `5.0.0`, `5.0.0 (dev)` for the test image `5.0.0-dev.<date>`,
 * `5.1.0 (rc.1)` for a pre-release.
 */
export function shortVersion(version: string): string {
  const release = releaseOf(version);
  const preRelease = version.slice(release.length + 1).replace(/\.\d{14}$/, '');
  return preRelease ? `${release} (${preRelease})` : release;
}
