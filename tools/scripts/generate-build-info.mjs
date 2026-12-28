#!/usr/bin/env node
/**
 * Writes apps/server/build-info.json (gitignored): what this build is. The production build compiles it into the UI
 * (apps/web/build-prod.mjs) and the server reads it at start, so both sides of one build name the same time.
 *
 * BUILD_VERSION: a test image's own version (`5.0.0-dev.<date>`), else package.json's.
 * BUILD_TIME:    one for all platforms of an image (CI), else now.
 * COMMIT_SHA:    the commit it is built from.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { BUILD_VERSION, BUILD_TIME, COMMIT_SHA, GITHUB_SHA } = process.env;

const time = BUILD_TIME ? new Date(BUILD_TIME) : new Date();
if (Number.isNaN(time.getTime())) throw new Error(`BUILD_TIME is not a date: ${BUILD_TIME}`);

const info = {
  version: BUILD_VERSION || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
  commit: COMMIT_SHA || GITHUB_SHA || 'local-build',
  time: time.toISOString(),
};
writeFileSync(join(root, 'apps/server/build-info.json'), JSON.stringify(info, null, 2) + '\n');
console.log('Generated apps/server/build-info.json:', info);
