#!/usr/bin/env node
/**
 * Deletes old test images from GHCR (job `image-cleanup` in .github/workflows/build.yml). Releases, pre-releases, `dev`
 * and `edge` are never touched.
 *
 *   GITHUB_TOKEN=… node tools/scripts/prune-images.mjs [--dry-run]
 *
 * A multi-platform image is an index under the tags plus one untagged manifest per platform. Deleting by age or "untagged"
 * alone would break the images kept, so every kept index is read first, and what it points at stays.
 */

import { fileURLToPath } from 'node:url';

const OWNER = 'localess';
const IMAGE = 'localess';
const DAY_MS = 86_400_000;

/** How many dated dev images (`5.0.0-dev.<date>`) stay. */
export const KEEP_DEV = 20;
/** Days an untagged manifest stays: a running build pushes its platforms before the index that names them. */
const KEEP_UNTAGGED_DAYS = 1;

const DEV_TAG = /^\d+\.\d+\.\d+-dev\.(\d{14})$/;

/**
 * The versions to delete. `versions`: `{ id, digest, tags, createdAt }`; `childrenOf(digest)`: the digests an index points
 * at, none for a single manifest. It rejects when the registry can't say, and then nothing is deleted.
 */
export async function imagesToDelete(versions, childrenOf, now) {
  const isRecent = version => now.getTime() - Date.parse(version.createdAt) <= KEEP_UNTAGGED_DAYS * DAY_MS;
  const devDate = version => version.tags.map(tag => DEV_TAG.exec(tag)?.[1]).find(Boolean);
  const keptDev = new Set(
    versions
      .filter(devDate)
      .sort((a, b) => devDate(b).localeCompare(devDate(a)))
      .slice(0, KEEP_DEV),
  );

  // Every tag has to be one that expires: a dated dev image that `dev` still points at stays.
  const expired = version => version.tags.length > 0 && version.tags.every(tag => DEV_TAG.test(tag)) && !keptDev.has(version);

  const inUse = new Set();
  for (const version of versions) {
    if (version.tags.length && !expired(version)) for (const digest of await childrenOf(version.digest)) inUse.add(digest);
  }
  return versions.filter(version => expired(version) || (!version.tags.length && !inUse.has(version.digest) && !isRecent(version)));
}

async function request(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${init?.method ?? 'GET'} ${url}: HTTP ${response.status} ${await response.text()}`);
  return response;
}

/** Reads what an index points at from the registry. */
export async function registryChildren(token) {
  const login = await request(`https://ghcr.io/token?service=ghcr.io&scope=repository:${OWNER}/${IMAGE}:pull`, {
    headers: token ? { Authorization: `Basic ${Buffer.from(`${OWNER}:${token}`).toString('base64')}` } : {},
  });
  const { token: pullToken } = await login.json();
  return async digest => {
    const manifest = await request(`https://ghcr.io/v2/${OWNER}/${IMAGE}/manifests/${digest}`, {
      headers: {
        Authorization: `Bearer ${pullToken}`,
        Accept: [
          'application/vnd.oci.image.index.v1+json',
          'application/vnd.oci.image.manifest.v1+json',
          'application/vnd.docker.distribution.manifest.list.v2+json',
          'application/vnd.docker.distribution.manifest.v2+json',
        ].join(', '),
      },
    });
    return ((await manifest.json()).manifests ?? []).map(it => it.digest);
  };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is not set');
  const dryRun = process.argv.includes('--dry-run');
  const api = `https://api.github.com/orgs/${OWNER}/packages/container/${IMAGE}/versions`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };

  const versions = [];
  for (let page = 1; ; page++) {
    const found = await (await request(`${api}?per_page=100&page=${page}`, { headers })).json();
    versions.push(...found.map(it => ({ id: it.id, digest: it.name, tags: it.metadata.container.tags, createdAt: it.created_at })));
    if (found.length < 100) break;
  }

  const old = await imagesToDelete(versions, await registryChildren(token), new Date());
  for (const version of old) {
    console.log(`${dryRun ? 'Would delete' : 'Deleting'} ${version.tags.join(', ') || version.digest} (${version.createdAt})`);
    if (!dryRun) await request(`${api}/${version.id}`, { method: 'DELETE', headers });
  }
  console.log(`${versions.length} versions, ${old.length} ${dryRun ? 'to delete' : 'deleted'}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
