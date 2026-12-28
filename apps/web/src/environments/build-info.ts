/** What a production build is: written by `pnpm version:generate`, compiled in by `build-prod.mjs`. */
export interface BuildInfo {
  /** `5.1.0`, or a test image's own `5.1.0-dev.<date>`. */
  version: string;
  commit: string;
  /** ISO 8601, UTC. The server of the same build names the same time (`X-Localess-Build-Time`). */
  time: string;
}

declare const LOCALESS_BUILD: BuildInfo | undefined;

/** Undefined in a development build (`ng serve`, `pnpm build`). */
export const buildInfo: BuildInfo | undefined = typeof LOCALESS_BUILD === 'undefined' ? undefined : LOCALESS_BUILD;
