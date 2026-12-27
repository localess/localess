import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

import { ChangeEvent, ChangeEventsService, RESYNC_EVENT } from './change-events.service';
import { TabPresenceService } from './tab-presence.service';

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen?: () => void;
  closed = false;
  private listener?: (message: { data: string }) => void;

  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }

  addEventListener(_type: string, listener: (message: { data: string }) => void): void {
    this.listener = listener;
  }

  close(): void {
    this.closed = true;
  }

  send(event: ChangeEvent): void {
    this.listener?.({ data: JSON.stringify(event) });
  }
}

describe('ChangeEventsService', () => {
  const change: ChangeEvent = { spaceId: 's1', entity: 'contents', id: 'c1', op: 'updated' };
  let away: BehaviorSubject<boolean>;
  let serverActive: ReturnType<typeof vi.fn>;

  function setup() {
    away = new BehaviorSubject(false);
    serverActive = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: TabPresenceService, useValue: { away$: away, serverActive } }],
    });
    const events: ChangeEvent[] = [];
    const subscription = TestBed.inject(ChangeEventsService)
      .changes('s1')
      .subscribe(it => events.push(it));
    return { events, subscription, sources: FakeEventSource.all };
  }

  beforeEach(() => {
    FakeEventSource.all = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("opens one connection to the space's stream for all its subscribers, closed with the last one", () => {
    const { events, subscription, sources } = setup();
    const other = TestBed.inject(ChangeEventsService).changes('s1').subscribe();
    expect(sources.map(it => it.url)).toEqual(['/api/app/spaces/s1/events']);
    sources[0].onopen?.();
    sources[0].send(change);
    expect(events).toEqual([change]);
    subscription.unsubscribe();
    expect(sources[0].closed).toBe(false);
    other.unsubscribe();
    expect(sources[0].closed).toBe(true);
  });

  it('refetches everything when the browser reconnects by itself', () => {
    const { events, sources } = setup();
    sources[0].onopen?.();
    expect(events).toEqual([]);
    sources[0].onopen?.();
    expect(events).toEqual([RESYNC_EVENT]);
  });

  it('disconnects while the tab is away; back again, it reconnects and refetches everything', () => {
    const { events, sources } = setup();
    sources[0].onopen?.();
    away.next(true);
    expect(sources).toHaveLength(1);
    expect(sources[0].closed).toBe(true);

    away.next(false);
    expect(sources).toHaveLength(2);
    expect(sources[1].closed).toBe(false);
    expect(events).toEqual([]);
    sources[1].onopen?.();
    expect(events).toEqual([RESYNC_EVENT]);
    sources[1].send(change);
    expect(events).toEqual([RESYNC_EVENT, change]);
  });

  it('refetches after the tab was away even if the stream had not opened before', () => {
    const { events, sources } = setup();
    away.next(true);
    away.next(false);
    sources[1].onopen?.();
    expect(events).toEqual([RESYNC_EVENT]);
  });

  it('opens nothing for a tab that is away, until it is back', () => {
    const { subscription, sources } = setup();
    away.next(true);
    subscription.unsubscribe();
    const again = TestBed.inject(ChangeEventsService).changes('s1').subscribe();
    expect(sources).toHaveLength(1);
    away.next(false);
    expect(sources).toHaveLength(2);
    again.unsubscribe();
    away.next(true);
    away.next(false);
    expect(sources).toHaveLength(2);
  });

  it("takes a task's progress as a sign that the server is working, another change not", () => {
    const { sources } = setup();
    sources[0].send(change);
    expect(serverActive).not.toHaveBeenCalled();
    sources[0].send({ spaceId: 's1', entity: 'tasks', id: 't1', op: 'progress', progress: { step: 'Writing', done: 1 } });
    expect(serverActive).toHaveBeenCalledTimes(1);
  });
});
