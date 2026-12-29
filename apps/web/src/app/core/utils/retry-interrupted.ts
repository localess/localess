import { HttpErrorResponse } from '@angular/common/http';
import { MonoTypeOperatorFunction, retry, throwError, timer } from 'rxjs';

const RETRIES = 3;
const FIRST_DELAY_MS = 2_000;
/** No answer at all, or a proxy's while the server behind it is gone, restarting or too slow. */
const INTERRUPTED = [0, 502, 503, 504];

/**
 * Sends a request again (after 2, 4 and 8 seconds) when the connection or the server went away under it, as during an update of the
 * server. For requests that may be repeated. An answer of the server itself, such as a 424, is not retried.
 */
export function retryInterrupted<T>(): MonoTypeOperatorFunction<T> {
  return retry({
    count: RETRIES,
    delay: (error: unknown, attempt) =>
      error instanceof HttpErrorResponse && INTERRUPTED.includes(error.status)
        ? timer(FIRST_DELAY_MS * 2 ** (attempt - 1))
        : throwError(() => error),
  });
}
