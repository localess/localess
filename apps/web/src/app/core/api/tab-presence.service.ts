import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, Injectable } from '@angular/core';
import { BehaviorSubject, distinctUntilChanged, Observable } from 'rxjs';

/** How long a tab may be hidden before it counts as away. */
export const AWAY_AFTER_MS = 5 * 60_000;
/** How long a tab may be shown without any input before it counts as away. */
export const UNUSED_AFTER_MS = 30 * 60_000;

/** What someone at the tab does. Input in the Visual Editor's preview stays there: it is another site's frame. */
const INPUT_EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const;

/**
 * Whether anyone may be using this browser tab. It is away once it was hidden for five minutes (another tab in front,
 * the window minimised), or shown for thirty without mouse, touch or keyboard; showing it or any input ends that at
 * once. What talks to the server by itself stops meanwhile (live updates, the version check): a forgotten tab must not
 * keep a server running that starts and stops on request.
 *
 * A task keeps the tab from going away: the server may be stopped once no tab is connected, and would cut it off.
 */
@Injectable({ providedIn: 'root' })
export class TabPresenceService {
  private readonly document = inject(DOCUMENT);
  private readonly state = new BehaviorSubject(false);
  private timer?: ReturnType<typeof setTimeout>;
  /** When the tab goes away, unless something happens. Input only moves it: a timer per mouse move would be a waste. */
  private deadline = 0;
  private busy = false;

  /** Now, then on each change. */
  readonly away$: Observable<boolean> = this.state.pipe(distinctUntilChanged());

  constructor() {
    const window = this.document.defaultView;
    const update = () => this.update();
    const input = (event: Event) => this.input(event);
    const options = { capture: true, passive: true };
    this.document.addEventListener('visibilitychange', update);
    window?.addEventListener('focus', input);
    for (const type of INPUT_EVENTS) this.document.addEventListener(type, input, options);
    inject(DestroyRef).onDestroy(() => {
      this.document.removeEventListener('visibilitychange', update);
      window?.removeEventListener('focus', input);
      for (const type of INPUT_EVENTS) this.document.removeEventListener(type, input, options);
      clearTimeout(this.timer);
    });
    // A tab may be opened in the background.
    this.update();
  }

  /** While true (a task the user started runs), the tab doesn't go away. */
  setBusy(busy: boolean): void {
    this.busy = busy;
  }

  /** The server is working on something (a task reported progress): at least five more minutes. */
  serverActive(): void {
    if (!this.state.value) this.deadline = Math.max(this.deadline, Date.now() + AWAY_AFTER_MS);
  }

  /** The tab was shown or hidden. */
  private update(): void {
    if (!this.hidden()) this.present();
    else if (!this.state.value) this.wait(AWAY_AFTER_MS);
  }

  private input(event: Event): void {
    // Browsers also send a move when the page changes under a mouse that lies still.
    const { movementX, movementY } = event as PointerEvent;
    if (event.type === 'pointermove' && movementX === 0 && movementY === 0) return;
    if (this.hidden()) return;
    if (this.state.value) this.present();
    else this.deadline = Date.now() + UNUSED_AFTER_MS;
  }

  private present(): void {
    this.wait(UNUSED_AFTER_MS);
    this.state.next(false);
  }

  private wait(ms: number): void {
    this.deadline = Date.now() + ms;
    this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.busy) this.wait(AWAY_AFTER_MS);
      else if (Date.now() < this.deadline) this.schedule();
      else this.state.next(true);
    }, this.deadline - Date.now());
  }

  private hidden(): boolean {
    return this.document.visibilityState === 'hidden';
  }
}
