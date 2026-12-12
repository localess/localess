import type { FastifyRequest } from 'fastify';

import type { AppConfig } from '../../infra/config/config.js';

/**
 * The app's public origin: LOCALESS_PUBLIC_URL, or the request's (trustProxy honours X-Forwarded-*). The fallback is
 * the caller's choice, so only use it for a URL that goes back to that caller (an OAuth redirect, a link shown to the
 * admin who asked); a link sent to someone else (an email) uses `config.publicUrl` (`PasswordResetService.request`).
 */
export function publicOrigin(config: AppConfig, request: FastifyRequest): string {
  return config.publicUrl ?? `${request.protocol}://${request.host}`;
}
