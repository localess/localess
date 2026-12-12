import { Injectable } from '@nestjs/common';

import { AttemptCounter } from '../utils/attempt-counter.js';

/** Failed sign-ins one email may have in LOGIN_FAILURE_WINDOW_MS, whatever addresses they come from. */
export const LOGIN_FAILURES_PER_EMAIL = 10;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
/** Reset emails one address may be sent in RESET_REQUEST_WINDOW_MS. */
export const RESET_REQUESTS_PER_EMAIL = 3;
export const RESET_REQUEST_WINDOW_MS = 60 * 60 * 1000;

/**
 * Limits per email address, on top of the per-client limit of the routes (`@RouteConfig({ rateLimit })`): guesses at
 * one account spread over many addresses, and reset emails flooding one inbox. Counted for any email, with an account
 * or not, so the limits say nothing about which emails have one. In memory, per instance.
 */
@Injectable()
export class SignInThrottleService {
  private readonly loginFailures = new AttemptCounter(LOGIN_FAILURES_PER_EMAIL, LOGIN_FAILURE_WINDOW_MS);
  private readonly resetRequests = new AttemptCounter(RESET_REQUESTS_PER_EMAIL, RESET_REQUEST_WINDOW_MS);

  /**
   * Seconds until this email may sign in again; 0 when it may. While limited, the right password is refused too:
   * otherwise the limit would only tell a guesser which attempt was right.
   */
  loginRetryAfter(email: string): number {
    return this.loginFailures.retryAfter(key(email));
  }

  recordLoginFailure(email: string): void {
    this.loginFailures.add(key(email));
  }

  /** A successful sign-in: the email starts again from no failures. */
  clearLoginFailures(email: string): void {
    this.loginFailures.clear(key(email));
  }

  /** A password reset: the owner proved the email is theirs, so it starts again from no failures and no requests. */
  clear(email: string): void {
    this.loginFailures.clear(key(email));
    this.resetRequests.clear(key(email));
  }

  /** Counts a reset request: 0 when it may be sent, else the seconds until one may (the refused one isn't counted). */
  takeResetRequest(email: string): number {
    const wait = this.resetRequests.retryAfter(key(email));
    if (!wait) this.resetRequests.add(key(email));
    return wait;
  }
}

const key = (email: string): string => email.trim().toLowerCase();
