import { hasRole, type UserRole } from '@localess/shared';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';

import { AUTH_KIND, type AuthKind, BEFORE_PASSWORD_CHANGE, IS_PUBLIC, REQUIRED_ROLES, SIGNED_IN } from './decorators.js';
import { SessionService } from './services/session.service.js';
import { SpaceAccessService } from './services/space-access.service.js';
import { SESSION_COOKIE } from './utils/session-cookie.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-requested-with';
/** The 403 `error` of a session that must change its password first (`User.passwordChangeRequired`). */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

/**
 * Global guard: every route needs a session unless marked `@Public()` (or a token route), then the route's
 * `@RequireRole` is checked against the user's role, or `@SignedIn()` lets any session through. A session route that
 * declares neither is refused (403, logged): forgetting the role must not open a route to every signed-in user.
 *
 * On a route with `:spaceId` the role is the one in that space (`SpaceAccessService`), elsewhere the global role. A
 * user without a role in the space gets the 404 of a space that does not exist, so nobody learns of spaces they can't
 * open; a role that is too low is a 403.
 *
 * A user signing in with a password someone else chose (generated on first boot, LOCALESS_ADMIN_PASSWORD, Add User)
 * reaches only the routes marked `@AllowBeforePasswordChange()` until they set their own: 403 `PASSWORD_CHANGE_REQUIRED`
 * everywhere else, so the old password is never enough to use the app, whatever the client does.
 *
 * CSRF: the session cookie is SameSite=Lax, and every state-changing request that relies on it must
 * also carry `X-Requested-With` — a header a cross-site form or image can't set. The CDN and Management APIs
 * authenticate with tokens through their own guards (`@CdnToken`, `@ManagementToken`), not cookies, so they're exempt.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly sessionService: SessionService,
    private readonly spaceAccessService: SpaceAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const targets = [context.getHandler(), context.getClass()];

    // Token routes are authenticated by their own guard (@CdnToken / @ManagementToken) and send no cookie: no CSRF check.
    if (this.reflector.getAllAndOverride<AuthKind | undefined>(AUTH_KIND, targets)) return true;

    if (!SAFE_METHODS.has(request.method) && !request.headers[CSRF_HEADER]) {
      throw new ForbiddenException('Missing X-Requested-With header');
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const session = await this.sessionService.resolve(request.cookies?.[SESSION_COOKIE]);
    if (!session) throw new UnauthorizedException();
    request.user = session.user;
    request.sessionId = session.id;

    if (session.passwordChangeRequired && !this.reflector.getAllAndOverride<boolean>(BEFORE_PASSWORD_CHANGE, targets)) {
      throw new ForbiddenException({ statusCode: 403, error: PASSWORD_CHANGE_REQUIRED, message: 'Choose a new password first' });
    }

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(REQUIRED_ROLES, targets);
    if (roles) {
      const spaceId = (request.params as Record<string, string> | undefined)?.['spaceId'];
      request.role = spaceId === undefined ? session.user.role : await this.spaceAccessService.findRole(session.user, spaceId);
      if (hasRole({ role: request.role }, roles)) return true;
      if (spaceId !== undefined && !request.role) throw new NotFoundException('Space not found');
      throw new ForbiddenException();
    }
    if (this.reflector.getAllAndOverride<boolean>(SIGNED_IN, targets)) return true;
    this.logger.error(`${context.getClass().name}.${context.getHandler().name} declares no access (@RequireRole or @SignedIn): refused`);
    throw new ForbiddenException();
  }
}
