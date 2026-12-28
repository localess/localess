# tools

Repository tooling, not part of any workspace package.

| Path | Purpose | Run |
|---|---|---|
| `scripts/bump-version.mjs` | Bumps the version in every `package.json` (the server, the UI and the Open API description read theirs) and the released image tag in `docker-compose.yml`, the README and `docs/deployment/docker.md`; `next-version.mjs` computes it (a pre-release counts as npm does) | `pnpm version:patch` (or `:minor`, `:major`), or an exact version: `pnpm version:set 5.1.0-rc.1` |
| `scripts/generate-build-info.mjs` | Writes `apps/server/build-info.json` (version, or `BUILD_VERSION`, commit and build time), which the UI build compiles in and the server reads at start | `pnpm version:generate`, before the production build (the Dockerfile) |
| `scripts/image-version.mjs` | The version and tags of the Docker image a branch or tag publishes ([docs](../docs/deployment/docker.md#test-images)) | CI (job `image-version`) |
| `scripts/prune-images.mjs` | Deletes old test images from GHCR, never a release | CI (job `image-cleanup`); `--dry-run` lists them (needs a `GITHUB_TOKEN` with `read:packages`) |
| `scripts/generate-locale-flags.mjs` | Regenerates `apps/web/src/app/shared/components/locale-icon/locale-flags.ts` from `circle-flags` | `node tools/scripts/generate-locale-flags.mjs` after upgrading the package |
| `openapi/` | Third-party OpenAPI specs for client generation | `pnpm generate:github` |

`pnpm test:scripts` runs the `*.test.mjs` suites here.
