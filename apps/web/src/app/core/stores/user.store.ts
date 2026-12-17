import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { User, UserRole } from '@localess/shared';
import { tapResponse } from '@ngrx/operators';
import { patchState, signalStore, withComputed, withHooks, withMethods, withProps, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { pipe, retry, switchMap, throwError, timer } from 'rxjs';

const LS_KEY = 'LL-USER-STATE';

export interface UserState {
  id: string;
  displayName: string | undefined | null;
  initials: string | undefined | null;
  email: string | undefined | null;
  emailVerified: boolean;
  role: UserRole | undefined;
  photoUrl: string | undefined;
  /** Whether the user has a password (without one, only a reset link sets it). */
  hasPassword: boolean;
  /** The password was chosen by someone else: the server refuses everything but changing it (`/auth/password`). */
  passwordChangeRequired: boolean;
  // Authenticated
  isAuthenticated: boolean;
  /** The session check (`GET /api/auth/me`) has answered at least once. */
  loaded: boolean;
  /** The session check failed without an answer about the session (the server is restarting or out of reach) and is retried. */
  unreachable: boolean;
}

export const initialState: UserState = {
  id: '',
  displayName: undefined,
  initials: undefined,
  email: undefined,
  emailVerified: false,
  role: undefined,
  photoUrl: undefined,
  hasPassword: false,
  passwordChangeRequired: false,
  isAuthenticated: false,
  loaded: false,
  unreachable: false,
};

const initialStateFactory = (): UserState => {
  const state = localStorage.getItem(LS_KEY);
  if (state) {
    return { ...initialState, ...JSON.parse(state), loaded: false, unreachable: false };
  }
  return { ...initialState };
};

/** The signed-in user as state: identity, how they sign in and role (from the session). */
export function userToState(user: User): Partial<UserState> {
  return {
    id: user.id,
    displayName: user.displayName,
    initials: user.displayName
      ? user.displayName
          .split(' ')
          .map(n => n[0])
          .join('')
          .toUpperCase()
      : undefined,
    email: user.email,
    emailVerified: user.emailVerified,
    photoUrl: user.photoUrl || undefined,
    role: user.role,
    hasPassword: user.hasPassword === true,
    passwordChangeRequired: user.passwordChangeRequired === true,
    isAuthenticated: true,
    loaded: true,
  };
}

/**
 * A failed session check that says nothing about the session: no answer (status 0: the server is down, restarting or
 * out of reach), a timeout, a rate limit, or a server error (a proxy's 502/503 while the container restarts). Only an
 * answer about the session (401) signs the user out.
 */
export function isRetryableSessionError(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return false;
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

/** 1 s, 2 s, 4 s, then every 10 s. */
export const sessionRetryDelay = (attempt: number): number => (attempt <= 3 ? 1000 * 2 ** (attempt - 1) : 10_000);

export const UserStore = signalStore(
  { providedIn: 'root' },
  withState<UserState>(initialStateFactory),
  withProps(store => ({
    /** `loaded` as an observable, created once with the store, for guards that must wait for the session check. */
    loaded$: toObservable(store.loaded),
  })),
  withMethods(state => {
    const http = inject(HttpClient);
    const signedIn = (user: User) => {
      patchState(state, { ...userToState(user), unreachable: false });
      localStorage.setItem(LS_KEY, JSON.stringify({ isAuthenticated: true }));
    };
    const signedOut = () => {
      patchState(state, { ...initialState, loaded: true });
      localStorage.setItem(LS_KEY, JSON.stringify({ isAuthenticated: false }));
    };
    return {
      /**
       * Reads the session. A 401 means signed out. A failure that says nothing about the session (a restart) is retried
       * until the server answers, with `loaded` false meanwhile, so the guards wait and a deep link is kept.
       */
      load: rxMethod<void>(
        pipe(
          switchMap(() =>
            http.get<{ user: User }>('/api/auth/me').pipe(
              retry({
                delay: (error: unknown, attempt: number) => {
                  if (!isRetryableSessionError(error)) return throwError(() => error);
                  patchState(state, { unreachable: true });
                  return timer(sessionRetryDelay(attempt));
                },
              }),
            ),
          ),
          tapResponse({
            next: ({ user }) => signedIn(user),
            error: () => signedOut(),
          }),
        ),
      ),
      signedIn,
      signedOut,
    };
  }),
  withComputed(state => {
    return {
      isRoleAdmin: computed(() => state.role() === 'ADMIN'),
    };
  }),
  withHooks({
    onInit: store => {
      store.load();
    },
  }),
);
