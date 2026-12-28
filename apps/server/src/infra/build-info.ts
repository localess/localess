import { readFileSync } from 'node:fs';

/* The same relative paths from `src`, `dist` and the image. */
const PACKAGE_JSON = new URL('../../package.json', import.meta.url);
const BUILD_INFO = new URL('../../build-info.json', import.meta.url);

/**
 * The release: the server's own `package.json` version. Not the version in build-info.json (`5.1.0-dev.<date>`): a
 * self-built image may set that to any text, and clients compare this one.
 */
export const SERVER_VERSION = (JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')) as { version: string }).version;

/** When this server was built (ISO 8601, UTC): the time compiled into the UI of the same build. */
export const BUILD_TIME = readBuildTime(BUILD_INFO);

/** Undefined without the file `pnpm version:generate` writes (development), or with something else in it. */
export function readBuildTime(file: URL | string): string | undefined {
  try {
    const { time } = JSON.parse(readFileSync(file, 'utf8')) as { time?: unknown };
    return typeof time === 'string' && new Date(time).toISOString() === time ? time : undefined;
  } catch {
    return undefined;
  }
}
