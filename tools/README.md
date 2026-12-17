# tools

Repository tooling, not part of any workspace package.

| Path | Purpose | Run |
|---|---|---|
| `scripts/bump-version.mjs` | Bumps the version in every `package.json`, the web environments, the server OpenAPI spec, and the released image tag in `docker-compose.yml`, the README and `docs/deployment/docker.md`; `next-version.mjs` computes it (a pre-release counts as npm does) | `pnpm version:patch` (or `:minor`, `:major`), or an exact version: `pnpm version:set 5.1.0-rc.1` |
| `scripts/generate-version.js` | Writes `version.json` (version + `GITHUB_SHA`) into the web build | `pnpm version:generate` (CI) |
| `scripts/generate-locale-flags.mjs` | Regenerates `apps/web/src/app/shared/components/locale-icon/locale-flags.ts` from `circle-flags` | `node tools/scripts/generate-locale-flags.mjs` after upgrading the package |
| `openapi/` | Third-party OpenAPI specs for client generation | `pnpm generate:github` |

`pnpm test:scripts` runs the `*.test.mjs` suites here.
