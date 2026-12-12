#!/usr/bin/env node
/**
 * Usage:
 *   node tools/scripts/bump-version.mjs [major|minor|patch]   (pnpm version:patch, …)
 *   node tools/scripts/bump-version.mjs 4.2.0-rc.1           (pnpm version:set 4.2.0-rc.1: an exact version)
 *
 * A pre-release (`-rc.1`, `-beta.2`) is tagged from any branch and never becomes `latest` (docs/deployment/docker.md).
 *
 * Bumps the version in:
 *   - package.json and every workspace package.json (apps/*, packages/*)
 *   - apps/web/src/environments/environment.ts
 *   - apps/web/src/environments/environment.prod.ts
 *   - apps/server/src/modules/schemas/utils/open-api.ts
 */

import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

import { nextVersion } from './next-version.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');

const BUMP_TYPE = process.argv[2];

function replaceInFile(filePath, pattern, replacement) {
  const content = readFileSync(filePath, 'utf8');
  const updated = content.replace(pattern, replacement);
  if (updated === content) {
    console.warn(`  [WARN] No change made in ${filePath} — pattern not matched`);
    return;
  }
  writeFileSync(filePath, updated, 'utf8');
  console.log(`  Updated ${filePath}`);
}

// Read current version from package.json
const pkgPath = resolve(ROOT, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const oldVersion = pkg.version;
let newVersion;
try {
  newVersion = nextVersion(oldVersion, BUMP_TYPE);
} catch (error) {
  console.error(`${error.message}\nUsage: node tools/scripts/bump-version.mjs [major|minor|patch|<version>]`);
  process.exit(1);
}

console.log(`Bumping ${BUMP_TYPE}: ${oldVersion} → ${newVersion}\n`);

// package.json
pkg.version = newVersion;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
console.log(`  Updated package.json`);

// Workspace package.json files
for (const group of ['apps', 'packages']) {
  for (const name of readdirSync(resolve(ROOT, group))) {
    const workspacePkgPath = resolve(ROOT, group, name, 'package.json');
    let workspacePkg;
    try {
      workspacePkg = JSON.parse(readFileSync(workspacePkgPath, 'utf8'));
    } catch {
      continue;
    }
    workspacePkg.version = newVersion;
    writeFileSync(workspacePkgPath, JSON.stringify(workspacePkg, null, 2) + '\n', 'utf8');
    console.log(`  Updated ${group}/${name}/package.json`);
  }
}

// Angular environment files — match:  version: '3.1.0',
const versionLinePattern = new RegExp(`(version:\\s*')[^']+(')`, 'g');
const versionLineReplacement = `$1${newVersion}$2`;

for (const rel of ['apps/web/src/environments/environment.ts', 'apps/web/src/environments/environment.prod.ts']) {
  replaceInFile(resolve(ROOT, rel), versionLinePattern, versionLineReplacement);
}

// open-api.service.ts — match the single `version: '4.1.0'` app-version line
replaceInFile(resolve(ROOT, 'apps/server/src/modules/schemas/utils/open-api.ts'), versionLinePattern, versionLineReplacement);

console.log(`\nDone. New version: ${newVersion}`);
