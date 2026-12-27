import { inject, Injectable } from '@angular/core';
import { TaskProgress } from '@localess/shared';
import { Observable, share } from 'rxjs';

import { TabPresenceService } from './tab-presence.service';

/** A server change event (see apps/server/src/events). `entity: '*'` means "anything may have changed". */
export interface ChangeEvent {
  spaceId: string | null;
  entity: string;
  id?: string;
  /** `progress`: a running task's live state, not a change of its row (nothing to read again). */
  op: 'created' | 'updated' | 'deleted' | 'progress';
  /** A task's kind (`tasks` and `task_logs` events). */
  kind?: string;
  progress?: TaskProgress;
}

/** Emitted after the stream reconnects: events sent while disconnected are lost, so everything refetches. */
export const RESYNC_EVENT: ChangeEvent = { spaceId: null, entity: '*', op: 'updated' };

/**
 * Server-sent change events, replacing Firestore realtime listeners: the global stream (`GET /api/app/events`: spaces,
 * users) and one per space (`GET /api/app/spaces/:spaceId/events`: everything in it, the space itself included). One
 * EventSource per stream, shared by every subscriber and closed with the last one. While the tab is away
 * (`TabPresenceService`) none is open; back again, they reconnect and everything refetches.
 */
@Injectable({ providedIn: 'root' })
export class ChangeEventsService {
  private readonly presence = inject(TabPresenceService);
  private readonly streams = new Map<string, Observable<ChangeEvent>>();

  /** Everything that changes in `spaceId`; spaces and users when `spaceId` is undefined. */
  changes(spaceId?: string): Observable<ChangeEvent> {
    const key = spaceId ?? '';
    let stream = this.streams.get(key);
    if (!stream) {
      stream = new Observable<ChangeEvent>(subscriber => {
        if (typeof EventSource === 'undefined') return undefined;
        const url = spaceId ? `/api/app/spaces/${encodeURIComponent(spaceId)}/events` : '/api/app/events';
        let source: EventSource | undefined;
        /** Events may have been missed: the stream was open before, or the tab was away. */
        let missed = false;
        const connect = () => {
          source = new EventSource(url);
          source.onopen = () => {
            if (missed) subscriber.next(RESYNC_EVENT);
            missed = true;
          };
          source.addEventListener('change', message => {
            try {
              const event = JSON.parse((message as MessageEvent<string>).data) as ChangeEvent;
              if (event.op === 'progress') this.presence.serverActive();
              subscriber.next(event);
            } catch {
              // ignore malformed events
            }
          });
        };
        const presence = this.presence.away$.subscribe(away => {
          source?.close();
          source = undefined;
          if (away) missed = true;
          else connect();
        });
        return () => {
          presence.unsubscribe();
          source?.close();
        };
      }).pipe(share({ resetOnRefCountZero: true }));
      this.streams.set(key, stream);
    }
    return stream;
  }
}
