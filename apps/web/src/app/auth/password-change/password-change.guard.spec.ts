import { signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { UserStore } from '@core/stores/user.store';
import { firstValueFrom, Observable } from 'rxjs';

import { passwordChangeGuard } from './password-change.guard';

describe('passwordChangeGuard', () => {
  function setup(isAuthenticated: boolean, passwordChangeRequired: boolean) {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: UserStore,
          useFactory: () => ({
            loaded$: toObservable(signal(true)),
            isAuthenticated: signal(isAuthenticated),
            passwordChangeRequired: signal(passwordChangeRequired),
          }),
        },
      ],
    });
  }

  const run = async () => {
    const result = await firstValueFrom(
      TestBed.runInInjectionContext(() => passwordChangeGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot)) as Observable<
        boolean | UrlTree
      >,
    );
    return result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : result;
  };

  it('shows the form to a user who must change their password', async () => {
    setup(true, true);
    expect(await run()).toBe(true);
  });

  it('sends anyone else into the app', async () => {
    setup(true, false);
    expect(await run()).toBe('/features');
  });

  it('sends a signed-out visitor to the login page', async () => {
    setup(false, false);
    expect(await run()).toBe('/auth/login');
  });
});
