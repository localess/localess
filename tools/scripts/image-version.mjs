#!/usr/bin/env node
/**
 * The version and the tags of the image CI publishes for a ref (job `image-version` in .github/workflows/build.yml,
 * docs/deployment/docker.md). Prints `version=…`, `tags=…` (comma-separated) and `time=…`, the build time of every
 * platform's image, for $GITHUB_OUTPUT.
 *
 * Reads GITHUB_REF, GITHUB_SHA and BRANCH_HEAD, the commit its branch is at now.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 20261217160258, in UTC: as the npm packages' `-dev.<date>` versions. */
const stamp = date => date.toISOString().replace(/\D/g, '').slice(0, 14);

/**
 * - `refs/tags/v5.0.0`: version 5.0.0, no tags here (docker/metadata-action makes `5.0.0`, `5.0`, `5` and `latest`)
 * - push to `dev`: 5.0.0-dev.<date> under that tag, which never moves, and `dev`
 * - push to `main`: 5.0.0-edge.<date> under `edge`
 * - anything else: no image
 *
 * `isHead` false: the branch moved on while this commit was tested (or an old run was repeated), so `dev` and `edge`
 * stay with the newer commit.
 */
export function imageVersion({ ref, packageVersion, isHead, now }) {
  if (ref.startsWith('refs/tags/v')) return { version: ref.slice('refs/tags/v'.length), tags: [] };
  if (!ref.startsWith('refs/heads/')) throw new Error(`No image is published for ${ref}`);
  const branch = ref.slice('refs/heads/'.length);
  const release = packageVersion.split('-')[0];
  const versionFor = name => `${release}-${name}.${stamp(now)}`;

  if (branch === 'dev') {
    const version = versionFor('dev');
    return { version, tags: isHead ? [version, 'dev'] : [version] };
  }
  if (branch === 'main') return { version: versionFor('edge'), tags: isHead ? ['edge'] : [] };
  throw new Error(`No image is published for a push to ${branch}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const { GITHUB_REF, GITHUB_SHA, BRANCH_HEAD } = process.env;
  const now = new Date();
  const { version, tags } = imageVersion({
    ref: GITHUB_REF,
    packageVersion: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
    isHead: BRANCH_HEAD === GITHUB_SHA,
    now,
  });
  console.log(`version=${version}\ntags=${tags.join(',')}\ntime=${now.toISOString()}`);
}
