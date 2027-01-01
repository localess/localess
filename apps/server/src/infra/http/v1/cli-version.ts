import type { FastifyRequest } from 'fastify';

import { V1Error } from './v1-error.js';

/** How `@localess/cli` names itself (`X-Localess-Agent`), since 5.0.0. */
const CLI_AGENT = 'Localess-CLI-Client';
/** A pre-release counts as its version: `5.4.0-dev.1` as `5.4.0`. */
const VERSION = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-|$)/;

/** Whether `version` is below `minimum`; one that is not a version is not. */
export function isOlderVersion(version: string, minimum: string): boolean {
  const [a, b] = [VERSION.exec(version), VERSION.exec(minimum)];
  if (!a || !b) return false;
  for (const part of [1, 2, 3]) {
    const difference = Number(a[part]) - Number(b[part]);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

/**
 * 426 for a `@localess/cli` older than `minimumVersion`, which would get the route wrong; it prints the npm command to update
 * (docs/v1-api.md). Helps people update, protects nothing: another client, or one that names no version, is served.
 */
export function assertCliVersion(request: FastifyRequest, minimumVersion: string, cacheControl: string): void {
  if (request.headers['x-localess-agent'] !== CLI_AGENT) return;
  if (!isOlderVersion(String(request.headers['x-localess-agent-version']), minimumVersion)) return;
  throw new V1Error(426, 'failed-precondition', `This endpoint needs ${CLI_AGENT} ${minimumVersion} or later`, {
    details: { agent: CLI_AGENT, minimumVersion },
    cacheControl,
  });
}
