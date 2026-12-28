import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { hasRole, UserRole } from '@localess/shared';
import { filter, map, take } from 'rxjs';

/**
 * The user's role on this page (`SpaceStore.role`) must be `roles`, or one of the list (`roles.ts` of @localess/shared, as
 * the server's `@RequireRole`). Below `spaces/:spaceId` it is the role in the URL's space: the parent route's
 * `spaceSelectionGuard` has selected it, from the loaded list, before this guard runs.
 *
 * Waits for the session check, so a deep link opened in a new tab is decided on the real role, not the initial state.
 */
export function roleGuard(roles: UserRole | readonly UserRole[]): CanActivateFn {
  return () => {
    const userStore = inject(UserStore);
    const spaceStore = inject(SpaceStore);
    const router = inject(Router);
    return toObservable(userStore.loaded).pipe(
      filter(Boolean),
      take(1),
      map(() => hasRole({ role: spaceStore.role() }, roles) || router.createUrlTree(['features'])),
    );
  };
}
