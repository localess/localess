import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AWAY_AFTER_MS, TabPresenceService } from './tab-presence.service';

describe('TabPresenceService', () => {
  let visibility: DocumentVisibilityState;

  const show = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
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

  it('does not count down in a visible tab because the server is working', () => {
    const { presence, away } = setup();
    presence.serverActive();
    vi.advanceTimersByTime(AWAY_AFTER_MS * 2);
    expect(away).toEqual([false]);
  });
});
