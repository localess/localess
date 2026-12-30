# @localess/ui

[Spartan](https://spartan.ng) Helm components (source only, no build step), one folder per component. The web app
imports them as `@spartan-ng/helm/<component>` through the `paths` in `apps/web/tsconfig.json`, and Tailwind scans
this folder through the `@source` in `apps/web/src/styles.css`.

The folders are Spartan's own source (`libs/helm/<component>/src` in the [spartan-ng/spartan](https://github.com/spartan-ng/spartan)
repository, specs left out), not CLI output: they keep the `spartan-*` marker classes (`spartan-button`,
`spartan-dialog-content`, …), and `apps/web/src/styles/style-nova.css` (Spartan's `libs/registry/src/styles/style-nova.css`)
styles them. The app and the e2e tests rely on some of those classes. The Spartan CLI instead inlines the utilities
and drops the markers, and it cannot write here anyway (the folder is outside the `apps/web` Angular workspace).

Local additions, to keep across a sync: `breadcrumb/src/lib/hlm-breadcrumb-button.ts` (and its exports in
`breadcrumb/src/index.ts`), and `icon/` (no longer shipped by Spartan).

The style is Spartan's `nova` with the `neutral` colours (`apps/web/src/styles.css`). Two colours of the light theme,
`--muted-foreground` and `--destructive`, are darker on purpose (WCAG AA contrast), and the same file has a hover rule for
destructive buttons. Keep all three across a sync.

**Upgrade or add a component:** bump `@spartan-ng/brain` in the `pnpm-workspace.yaml` catalog, check out that version's tag of the Spartan repository, copy
`libs/helm/<component>/src` over each folder here (without `*.spec.ts` and `__tests__`) and the nova stylesheet over
`apps/web/src/styles/style-nova.css`, then re-add the local additions above. A new component also needs its `paths`
entry. `@spartan-ng/cli` is not installed: nothing here uses it, and it
brings Nx and webpack with it. Material → Spartan notes: [docs/spartan-ui-migration.md](../../docs/spartan-ui-migration.md).
