/**
 * `ng build --configuration production` with what this build is compiled in (`src/environments/build-info.ts`), from the
 * file `pnpm version:generate` wrote. Without it the UI doesn't know its build, and never asks for a reload.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const file = join(import.meta.dirname, '../server/build-info.json');
const define = existsSync(file) ? ['--define', `LOCALESS_BUILD=${JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))}`] : [];
const ng = join(dirname(createRequire(import.meta.url).resolve('@angular/cli/package.json')), 'bin/ng.js');
const { status } = spawnSync(process.execPath, [ng, 'build', '--configuration', 'production', ...define, ...process.argv.slice(2)], {
  cwd: import.meta.dirname,
  stdio: 'inherit',
});
process.exit(status ?? 1);
