import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, CanActivateFn, Router } from '@angular/router';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { hasRole, UserRole } from '@localess/shared';
import { filter, map, take } from 'rxjs';

/** What `roleGuard` makes: the guard, with the roles it lets through (read again by `isPageAllowed`). */
export type RoleGuard = CanActivateFn & { readonly roles: UserRole | readonly UserRole[] };

/**
 * The user's role on this page (`SpaceStore.role`) must be `roles`, or one of the list (`roles.ts` of @localess/shared, as
 * the server's `@RequireRole`). Below `spaces/:spaceId` it is the role in the URL's space: the parent route's
 * `spaceSelectionGuard` has selected it, from the loaded list, before this guard runs.
 *
 * Waits for the session check, so a deep link opened in a new tab is decided on the real role, not the initial state.
 * It runs when a page is opened; a role that changes on the open page: `isPageAllowed`.
 */
export function roleGuard(roles: UserRole | readonly UserRole[]): RoleGuard {
  const guard: CanActivateFn = () => {
    const userStore = inject(UserStore);
    const spaceStore = inject(SpaceStore);
    const router = inject(Router);
    return toObservable(userStore.loaded).pipe(
      filter(Boolean),
      take(1),
      map(() => hasRole({ role: spaceStore.role() }, roles) || router.createUrlTree(['features'])),
    );
  };
  return Object.assign(guard, { roles });
}

/** Whether every `roleGuard` on the way to the open page (from its `root` snapshot down) would let `role` through now. */
export function isPageAllowed(root: ActivatedRouteSnapshot, role: UserRole | undefined): boolean {
  for (let route: ActivatedRouteSnapshot | null = root; route; route = route.firstChild) {
    const guards = (route.routeConfig?.canActivate ?? []) as Partial<RoleGuard>[];
    if (guards.some(it => it.roles !== undefined && !hasRole({ role }, it.roles))) return false;
  }
  return true;
}
