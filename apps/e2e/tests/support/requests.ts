import type { Page, Request } from '@playwright/test';

/** A page read the app sent: its query, and whether it was cancelled (aborted) or failed before an answer. */
export interface ListRead {
  query: string;
  failed: boolean;
}

/**
 * Records the page reads of a space's list (`GET /api/app/spaces/:id/<list>?…`, e.g. `assets`, `contents`) from now
 * on, the light lists (`/folders`, `/files`, `/documents`) left out. Each read's `query` without `page` and `size`.
 *
 * A read is `failed` only when it ends without an answer: Chromium sometimes reports a read the page has already
 * received and shown as aborted (`net::ERR_ABORTED` right after its 200), more often under load.
 */
export function recordListReads(page: Page, list: 'assets' | 'contents'): ListRead[] {
  const reads: ListRead[] = [];
  const recorded = new Map<Request, ListRead>();
  const answered = new Set<Request>();
  const pattern = new RegExp(`/api/app/spaces/[^/]+/${list}$`);
  const matches = (url: string) => pattern.test(new URL(url).pathname);
  const queryOf = (url: string) => {
    const params = new URL(url).searchParams;
    params.delete('page');
    params.delete('size');
    return params.toString();
  };
  page.on('request', request => {
    if (request.method() !== 'GET' || !matches(request.url())) return;
    const read = { query: queryOf(request.url()), failed: false };
    reads.push(read);
    recorded.set(request, read);
  });
  page.on('response', response => {
    if (recorded.has(response.request())) answered.add(response.request());
  });
  page.on('requestfailed', request => {
    const read = recorded.get(request);
    if (read && !answered.has(request)) read.failed = true;
  });
  return reads;
}
