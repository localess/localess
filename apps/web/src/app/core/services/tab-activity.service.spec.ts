import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TabPresenceService } from '@core/api/tab-presence.service';
import { TranslateLocaleService } from '@core/services/translate-locale.service';
import { DocumentTitleService } from '@core/title/document-title.service';
import { vi } from 'vitest';

import { TAB_ICON_FRAME_MS, TAB_ICON_SWAPPED, TabActivityService } from './tab-activity.service';

describe('TabActivityService', () => {
  const translating = signal(false);
  const percent = signal<number | undefined>(undefined);
  const setActivity = vi.fn();
  const setBusy = vi.fn();
  let icon: HTMLLinkElement;
  let touchIcon: HTMLLinkElement;

  function start() {
    TestBed.configureTestingModule({
      providers: [
        { provide: TabPresenceService, useValue: { setBusy } },
        { provide: TranslateLocaleService, useValue: { running: translating, percent } },
        { provide: DocumentTitleService, useValue: { setActivity } },
      ],
    });
    TestBed.inject(TabActivityService).start();
    TestBed.tick();
  }

  function set(running: boolean, done?: number) {
    translating.set(running);
    percent.set(done);
    TestBed.tick();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    translating.set(false);
    percent.set(undefined);
    icon = Object.assign(document.createElement('link'), { rel: 'icon', href: '/favicon-32x32.png' });
    touchIcon = Object.assign(document.createElement('link'), { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' });
    document.head.append(icon, touchIcon);
  });

  afterEach(() => {
    icon.remove();
    touchIcon.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('leaves the tab alone while nothing runs', () => {
    start();

    vi.advanceTimersByTime(TAB_ICON_FRAME_MS * 3);

    expect(setActivity).toHaveBeenLastCalledWith(undefined);
    expect(icon.href).toContain('/favicon-32x32.png');
  });

  it('swaps the tab icon while Translate Locale runs, and puts it back when it ends', () => {
    start();
    set(true);

    vi.advanceTimersByTime(TAB_ICON_FRAME_MS);
    expect(icon.href).toContain(TAB_ICON_SWAPPED);
    expect(touchIcon.href).toContain('/apple-touch-icon.png');
    vi.advanceTimersByTime(TAB_ICON_FRAME_MS);
    expect(icon.href).toContain('/favicon-32x32.png');
    vi.advanceTimersByTime(TAB_ICON_FRAME_MS);

    set(false);
    expect(icon.href).toContain('/favicon-32x32.png');
    vi.advanceTimersByTime(TAB_ICON_FRAME_MS * 3);
    expect(icon.href).toContain('/favicon-32x32.png');
  });

  it('leads the title with its progress, and keeps the tab connected until it ends', () => {
    start();
    expect(setBusy).toHaveBeenLastCalledWith(false);

    set(true);
    expect(setActivity).toHaveBeenLastCalledWith('Translate Locale…');
    expect(setBusy).toHaveBeenLastCalledWith(true);

    set(true, 42);
    expect(setActivity).toHaveBeenLastCalledWith('42% Translate Locale');

    set(false);
    expect(setActivity).toHaveBeenLastCalledWith(undefined);
    expect(setBusy).toHaveBeenLastCalledWith(false);
  });
});
