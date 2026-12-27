import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { UserStore } from '@core/stores/user.store';
import { filter, map, take } from 'rxjs';

/**
 * The "choose a new password" form is only for a signed-in user whose password was chosen by someone else
 * (`passwordChangeRequired`): signed out goes to the login page, anyone else into the app. Waits for the session check.
 */
export const passwordChangeGuard: CanActivateFn = () => {
  const userStore = inject(UserStore);
  const router = inject(Router);
  return userStore.loaded$.pipe(
    filter(Boolean),
    take(1),
    map(() => {
      if (!userStore.isAuthenticated()) return router.createUrlTree(['/auth/login']);
      return userStore.passwordChangeRequired() || router.createUrlTree(['/features']);
    }),
  );
};
