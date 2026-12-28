import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AWAY_AFTER_MS, TabPresenceService, UNUSED_AFTER_MS } from './tab-presence.service';

describe('TabPresenceService', () => {
  let visibility: DocumentVisibilityState;

  const show = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  /** A mouse move; `by` 0 is what a browser sends when the page changes under a mouse that lies still. */
  const move = (by = 1) => {
    const event = new Event('pointermove', { bubbles: true });
    Object.assign(event, { movementX: by, movementY: 0 });
    document.body.dispatchEvent(event);
  };

  function setup() {
    const presence = TestBed.inject(TabPresenceService);
    const away: boolean[] = [];
    presence.away$.subscribe(it => away.push(it));
    return { presence, away };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is away once the tab was hidden for five minutes, and back as soon as it is shown', () => {
    const { away } = setup();
    show('hidden');
    vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
    expect(away).toEqual([false]);
    vi.advanceTimersByTime(1);
    expect(away).toEqual([false, true]);
    show('visible');
    expect(away).toEqual([false, true, false]);
  });

  it('stays when the tab is shown again in time, and when it was never hidden', () => {
    const { away } = setup();
    vi.advanceTimersByTime(AWAY_AFTER_MS * 3);
    show('hidden');
    vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
    show('visible');
    vi.advanceTimersByTime(AWAY_AFTER_MS * 3);
    expect(away).toEqual([false]);
  });

  it('goes away in a tab that was opened in the background', () => {
    visibility = 'hidden';
    const { away } = setup();
    vi.advanceTimersByTime(AWAY_AFTER_MS);
    expect(away).toEqual([false, true]);
  });

  it("stays while the user's task runs, and goes away after it ended", () => {
    const { presence, away } = setup();
    presence.setBusy(true);
    show('hidden');
    vi.advanceTimersByTime(AWAY_AFTER_MS * 3);
    expect(away).toEqual([false]);
    presence.setBusy(false);
    vi.advanceTimersByTime(AWAY_AFTER_MS);
    expect(away).toEqual([false, true]);
  });

  it('waits five more minutes each time the server shows it is working', () => {
    const { presence, away } = setup();
    show('hidden');
    vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
    presence.serverActive();
    vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
    expect(away).toEqual([false]);
    vi.advanceTimersByTime(1);
    expect(away).toEqual([false, true]);
  });

  it('is away once the tab was shown for thirty minutes without input, and back with the next one', () => {
    const { away } = setup();
    vi.advanceTimersByTime(UNUSED_AFTER_MS - 1);
    expect(away).toEqual([false]);
    vi.advanceTimersByTime(1);
    expect(away).toEqual([false, true]);
    move();
    expect(away).toEqual([false, true, false]);
    vi.advanceTimersByTime(UNUSED_AFTER_MS);
    expect(away).toEqual([false, true, false, true]);
  });

  it.each(['pointerdown', 'wheel', 'keydown'])('stays while the tab is used: %s', type => {
    const { away } = setup();
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(UNUSED_AFTER_MS - 1);
      document.body.dispatchEvent(new Event(type, { bubbles: true }));
    }
    expect(away).toEqual([false]);
    vi.advanceTimersByTime(UNUSED_AFTER_MS);
    expect(away).toEqual([false, true]);
  });

  it('is back when its window gets the focus', () => {
    const { away } = setup();
    vi.advanceTimersByTime(UNUSED_AFTER_MS);
    window.dispatchEvent(new Event('focus'));
    expect(away).toEqual([false, true, false]);
  });

  it('is not used by a mouse that lies still while the page changes under it', () => {
    const { away } = setup();
    vi.advanceTimersByTime(UNUSED_AFTER_MS - 1);
    move(0);
    vi.advanceTimersByTime(1);
    move(0);
    expect(away).toEqual([false, true]);
  });

  it('gives a tab that was just used five minutes once it is hidden, not thirty', () => {
    const { away } = setup();
    move();
    show('hidden');
    vi.advanceTimersByTime(AWAY_AFTER_MS);
    expect(away).toEqual([false, true]);
  });

  it("stays unused but connected while the user's task runs or the server is working", () => {
    const { presence, away } = setup();
    presence.setBusy(true);
    vi.advanceTimersByTime(UNUSED_AFTER_MS * 2);
    presence.setBusy(false);
    presence.serverActive();
    vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
    expect(away).toEqual([false]);
    vi.advanceTimersByTime(AWAY_AFTER_MS);
    expect(away).toEqual([false, true]);
  });

  it('does not shorten the thirty minutes of a shown tab because the server is working', () => {
    const { presence, away } = setup();
    presence.serverActive();
    vi.advanceTimersByTime(UNUSED_AFTER_MS - 1);
    expect(away).toEqual([false]);
  });
});
