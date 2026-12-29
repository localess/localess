import type { UserRole } from '@localess/shared';
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import type { UserEntity } from '../shared/entities/user.entity.js';
import type { ApiToken } from './utils/api-token.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by AuthGuard for session-authenticated requests. */
    user?: UserEntity;
    sessionId?: string;
    /** Set by AuthGuard: the user's role in the route's space (`:spaceId`), elsewhere their global role; `null`: none. */
    role?: UserRole | null;
    /** Set by the token guards (`@CdnToken`, `@ManagementToken`). */
    apiToken?: ApiToken;
  }
}

/** The signed-in user (routes behind AuthGuard always have one). */
export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): UserEntity => {
  return context.switchToHttp().getRequest<FastifyRequest>().user as UserEntity;
});

export const CurrentSessionId = createParamDecorator((_: unknown, context: ExecutionContext): string => {
  return context.switchToHttp().getRequest<FastifyRequest>().sessionId as string;
});

/**
 * The role the route's `@RequireRole` was checked against: in the space of its `:spaceId`, else the global role. Code that
 * serves a space takes this one, never `CurrentUser().role`, which knows nothing of the user's role in the space.
 */
export const CurrentRole = createParamDecorator((_: unknown, context: ExecutionContext): UserRole | null => {
  return context.switchToHttp().getRequest<FastifyRequest>().role ?? null;
});

/** The API token a token guard accepted (routes behind `@CdnToken` / `@ManagementToken` always have one). */
export const CurrentToken = createParamDecorator((_: unknown, context: ExecutionContext): ApiToken => {
  return context.switchToHttp().getRequest<FastifyRequest>().apiToken as ApiToken;
});
