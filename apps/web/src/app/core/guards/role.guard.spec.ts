import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { ADMINS, ANY_ROLE, CONTENT_WRITERS, SPACE_ADMINS, UserRole } from '@localess/shared';
import { firstValueFrom, Observable } from 'rxjs';

import { isPageAllowed, roleGuard } from './role.guard';

describe('roleGuard', () => {
  function run(state: { role?: UserRole; loaded?: boolean }, roles: UserRole | readonly UserRole[]) {
    const loaded = signal(state.loaded ?? true);
    const redirect = {} as UrlTree;
    TestBed.configureTestingModule({
      providers: [
        { provide: UserStore, useValue: { loaded } },
        { provide: SpaceStore, useValue: { role: signal(state.role) } },
        { provide: Router, useValue: { createUrlTree: () => redirect } },
      ],
    });
    const result = TestBed.runInInjectionContext(() =>
      roleGuard(roles)({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    ) as Observable<boolean | UrlTree>;
    return { result, loaded, redirect };
  }

  it('lets a role of the list through, or the one role named', async () => {
    expect(await firstValueFrom(run({ role: 'editor' }, CONTENT_WRITERS).result)).toBe(true);
    TestBed.resetTestingModule();
    expect(await firstValueFrom(run({ role: 'admin' }, 'admin').result)).toBe(true);
  });

  it('redirects a role outside the list, or a user without a role', async () => {
    const denied = run({ role: 'viewer' }, CONTENT_WRITERS);
    expect(await firstValueFrom(denied.result)).toBe(denied.redirect);
    TestBed.resetTestingModule();
    const noRole = run({}, ADMINS);
    expect(await firstValueFrom(noRole.result)).toBe(noRole.redirect);
  });

  it('waits for the session check before deciding', async () => {
    const { result, loaded } = run({ role: 'admin', loaded: false }, ADMINS);
    let decided: boolean | UrlTree | undefined;
    const subscription = result.subscribe(it => (decided = it));
    TestBed.tick();
    expect(decided).toBeUndefined();
    loaded.set(true);
    TestBed.tick();
    expect(decided).toBe(true);
    subscription.unsubscribe();
  });
});

describe('isPageAllowed', () => {
  /** The open page's snapshots, from the root down, each with the guards of its route. */
  const page = (...guards: unknown[][]) =>
    guards.reduceRight<unknown>(
      (firstChild, canActivate) => ({ routeConfig: { canActivate }, firstChild }),
      null,
    ) as ActivatedRouteSnapshot;

  it('asks every roleGuard on the way to the page, and no other guard', () => {
    const settings = page([], [() => false], [roleGuard(SPACE_ADMINS)], []);
    expect(isPageAllowed(settings, 'admin')).toBe(true);
    expect(isPageAllowed(settings, 'space_admin')).toBe(true);
    expect(isPageAllowed(settings, 'editor')).toBe(false);
    expect(isPageAllowed(settings, undefined)).toBe(false);
    expect(isPageAllowed(page([roleGuard(ANY_ROLE)], [roleGuard('admin')]), 'space_admin')).toBe(false);
  });

  it('lets everyone on a page without one', () => {
    expect(isPageAllowed(page([], []), undefined)).toBe(true);
    expect(isPageAllowed({ routeConfig: null, firstChild: null } as unknown as ActivatedRouteSnapshot, undefined)).toBe(true);
  });
});
