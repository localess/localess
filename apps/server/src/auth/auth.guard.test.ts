import type { UserRole } from '@localess/shared';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import { AuthGuard } from './auth.guard.js';
import { Public, RequireRole, SignedIn } from './decorators.js';
import type { SessionService } from './services/session.service.js';
import { SpaceAccessService } from './services/space-access.service.js';

class Forgotten {
  route(): void {}
}
@SignedIn()
class AnySession {
  route(): void {}
}
@RequireRole('admin')
class AdminsOnly {
  route(): void {}
}
@RequireRole(['admin', 'editor'])
class Writers {
  route(): void {}
}
class Open {
  @Public()
  route(): void {}
}

const SPACE = '01890000-0000-7000-8000-00000000000a';

/**
 * The guard on `controller.route`, for a GET with the given session (`undefined`: none); with `space`, on a route of the
 * space `space.id` where the user's `space_members` row says `space.role`.
 */
function check(
  controller: new () => { route(): void },
  role: string | null | undefined,
  space?: { id?: string; role?: UserRole },
): Promise<boolean> {
  const sessions = {
    resolve: async () => (role === undefined ? undefined : { id: 's1', user: { id: 'u1', role } }),
  } as unknown as SessionService;
  const access = new SpaceAccessService({ findRole: async () => space?.role } as never);
  const request = {
    method: 'GET',
    headers: {},
    cookies: { localess_session: 'x' },
    params: space ? { spaceId: space.id ?? SPACE } : {},
  };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => controller.prototype.route,
    getClass: () => controller,
  };
  return new AuthGuard(new Reflector(), sessions, access).canActivate(context as never);
}

describe('AuthGuard: every session route declares its access', () => {
  it('refuses a session route that declares neither @RequireRole nor @SignedIn, even for an admin', async () => {
    await expect(check(Forgotten, 'admin')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets any session through @SignedIn, a user without a role included; none is a 401', async () => {
    await expect(check(AnySession, null)).resolves.toBe(true);
    await expect(check(AnySession, 'viewer')).resolves.toBe(true);
    await expect(check(AnySession, undefined)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('checks @RequireRole, and leaves @Public open without a session', async () => {
    await expect(check(AdminsOnly, 'admin')).resolves.toBe(true);
    await expect(check(AdminsOnly, 'editor')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(check(Open, undefined)).resolves.toBe(true);
  });

  it('checks a route of a space against the higher of the space role there and the global role', async () => {
    await expect(check(Writers, null, { role: 'editor' })).resolves.toBe(true);
    await expect(check(Writers, 'viewer', { role: 'editor' })).resolves.toBe(true);
    await expect(check(Writers, 'editor', { role: 'viewer' })).resolves.toBe(true);
    await expect(check(Writers, 'viewer', {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(check(Writers, null, { role: 'viewer' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('answers 404 without any role in the space, and never looks up an id that is no UUID', async () => {
    await expect(check(Writers, null, {})).rejects.toBeInstanceOf(NotFoundException);
    await expect(check(Writers, null, { id: 'nope', role: 'editor' })).rejects.toBeInstanceOf(NotFoundException);
  });
});
