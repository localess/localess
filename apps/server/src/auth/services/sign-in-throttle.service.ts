import { Injectable } from '@nestjs/common';

import { AttemptCounter } from '../utils/attempt-counter.js';

/**
 * Sign-ins one email may try from one client (IP) in LOGIN_ATTEMPT_WINDOW_MS, and from all clients together: a guesser
 * on one address locks only themselves out, while the owner's own client keeps its own count.
 */
export const LOGIN_ATTEMPTS_PER_CLIENT = 10;
export const LOGIN_ATTEMPTS_PER_EMAIL = 100;
export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
/** Reset emails one address may be sent in RESET_REQUEST_WINDOW_MS. */
export const RESET_REQUESTS_PER_EMAIL = 3;
export const RESET_REQUEST_WINDOW_MS = 60 * 60 * 1000;

/**
 * Limits per email address, on top of the per-client limit of the routes (`@RouteConfig({ rateLimit })`): guesses at
 * one account, from one client or spread over many, and reset emails flooding one inbox. Counted for any email, with an
 * account or not, so the limits say nothing about which emails have one. In memory, per instance.
 *
 * A sign-in is counted when it starts, before the password is checked: parallel guesses see each other. A success
 * clears the count of that email, and of that email from that client.
 */
@Injectable()
export class SignInThrottleService {
  private readonly clientAttempts = new AttemptCounter(LOGIN_ATTEMPTS_PER_CLIENT, LOGIN_ATTEMPT_WINDOW_MS);
  private readonly emailAttempts = new AttemptCounter(LOGIN_ATTEMPTS_PER_EMAIL, LOGIN_ATTEMPT_WINDOW_MS);
  private readonly resetRequests = new AttemptCounter(RESET_REQUESTS_PER_EMAIL, RESET_REQUEST_WINDOW_MS);

  /**
   * Counts a sign-in of `email` from `client`: 0 when it may go on, else the seconds until one may (the refused one
   * isn't counted). While limited, the right password is refused too: otherwise the limit would only tell a guesser
   * which attempt was right.
   */
  takeLoginAttempt(email: string, client: string): number {
    const wait = Math.max(this.clientAttempts.retryAfter(clientKey(email, client)), this.emailAttempts.retryAfter(key(email)));
    if (wait) return wait;
    this.clientAttempts.add(clientKey(email, client));
    this.emailAttempts.add(key(email));
    return 0;
  }

  /** A successful sign-in: the email, and the email from this client, start again from no attempts. */
  clearLoginAttempts(email: string, client: string): void {
    this.clientAttempts.clear(clientKey(email, client));
    this.emailAttempts.clear(key(email));
  }

  /** A password reset: the owner proved the email is theirs, so it starts again from no attempts, from any client, and no requests. */
  clear(email: string): void {
    const prefix = `${key(email)}\n`;
    this.clientAttempts.clearWhere(it => it.startsWith(prefix));
    this.emailAttempts.clear(key(email));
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
/** A newline can't be in an email (the login body is validated), so the email and the client never run together. */
const clientKey = (email: string, client: string): string => `${key(email)}\n${client}`;
