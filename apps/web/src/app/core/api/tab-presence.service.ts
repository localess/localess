import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, Injectable } from '@angular/core';
import { BehaviorSubject, distinctUntilChanged, Observable } from 'rxjs';

/** How long a tab may be hidden before it counts as away. */
export const AWAY_AFTER_MS = 5 * 60_000;

/**
 * Whether anyone may be looking at this browser tab. A tab hidden for five minutes (another tab in front, the window
 * minimised) is away until it is shown again. What talks to the server by itself stops meanwhile (live updates, the
 * version check): a forgotten tab must not keep a server running that starts and stops on request.
 *
 * A task keeps the tab from going away: the server may be stopped once no tab is connected, and would cut it off.
 */
@Injectable({ providedIn: 'root' })
export class TabPresenceService {
  private readonly document = inject(DOCUMENT);
  private readonly state = new BehaviorSubject(false);
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;

  /** Now, then on each change. */
  readonly away$: Observable<boolean> = this.state.pipe(distinctUntilChanged());

  constructor() {
    const update = () => this.update();
    this.document.addEventListener('visibilitychange', update);
    inject(DestroyRef).onDestroy(() => {
      this.document.removeEventListener('visibilitychange', update);
      clearTimeout(this.timer);
    });
    // A tab may be opened in the background.
    this.update();
  }

  /** While true (a task the user started runs), the tab doesn't go away. */
  setBusy(busy: boolean): void {
    this.busy = busy;
  }

  /** The server is working on something (a task reported progress): the five minutes start again. */
  serverActive(): void {
    if (this.timer !== undefined) this.wait();
  }

  private update(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.document.visibilityState !== 'hidden') this.state.next(false);
    else if (!this.state.value) this.wait();
  }

  private wait(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.busy) this.wait();
      else this.state.next(true);
    }, AWAY_AFTER_MS);
  }
}
