import { ANY_ROLE, hasRole } from '@localess/shared';
import { Injectable, Logger, MessageEvent } from '@nestjs/common';
import { endWith, filter, from, ignoreElements, interval, map, merge, Observable, share, switchMap, take, takeUntil } from 'rxjs';

import { SessionService } from '../../../auth/services/session.service.js';
import { type ChangeEvent, EventService } from '../../../infra/events/event.service.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { errorMessage } from '../../../shared/utils/error-message.js';
import { canReceive, isGlobal, isInSpace } from '../utils/event-access.js';

const HEARTBEAT_MS = 25_000;

/**
 * The App API's two change streams: the global one (spaces, users) and one per space (everything in it). Each user gets
 * only the events for data they may read (`canReceive`, with the role they had when connecting). A stream outlives no
 * change of that access: it checks its session on every heartbeat and at once on an event about its own user, and ends
 * when the session is gone (signed out, revoked, expired), the user is disabled or deleted, or the role changed. The
 * browser's EventSource then reconnects: with the new role (and resyncs), or gets 401 and stops. The heartbeat also keeps
 * proxies from closing idle streams. On shutdown every stream ends; the browser then connects to the next instance.
 */
@Injectable()
export class EventStreamService {
  private readonly logger = new Logger(EventStreamService.name);
  /** How often a stream sends a heartbeat and checks its session (tests shorten it). */
  heartbeatMs = HEARTBEAT_MS;

  constructor(
    private readonly eventService: EventService,
    private readonly sessionService: SessionService,
  ) {}

  /** Changes outside spaces: the spaces themselves (the space lists) and users. */
  findGlobal(user: UserEntity, sessionId: string): Observable<MessageEvent> {
    return this.messages(user, sessionId, isGlobal);
  }

  /** Everything that changes in the space, the space itself included (the controller's pipe checked it exists). */
  findSpace(user: UserEntity, sessionId: string, spaceId: string): Observable<MessageEvent> {
    return this.messages(user, sessionId, event => isInSpace(event, spaceId));
  }

  private messages(user: UserEntity, sessionId: string, scope: (event: ChangeEvent) => boolean): Observable<MessageEvent> {
    const listener = { id: user.id, role: user.role };
    const events = this.eventService.stream();
    const heartbeat = interval(this.heartbeatMs).pipe(share());
    const accessChanged = merge(heartbeat, events.pipe(filter(event => event.entity === 'users' && event.id === user.id))).pipe(
      // A newer trigger replaces a check still running: that one may have read the session before the change it comes
      // from was committed, so only the latest answer counts.
      switchMap(() => from(this.stillAllowed(sessionId, listener))),
      filter(allowed => !allowed),
      take(1),
    );
    // The events end when the server shuts down. The heartbeat would not: it would hold the connection, and the shutdown.
    const shutdown = events.pipe(ignoreElements(), endWith(true));
    return merge(
      events.pipe(
        filter(event => scope(event) && canReceive(listener, event)),
        map(event => ({ type: 'change', data: event }) satisfies MessageEvent),
      ),
      heartbeat.pipe(map(() => ({ type: 'heartbeat', data: {} }) satisfies MessageEvent)),
    ).pipe(takeUntil(merge(accessChanged, shutdown)));
  }

  /**
   * Whether the session still stands with the role the stream was opened with. A failed check keeps the stream (and is
   * tried again at the next heartbeat): ending every stream on a database hiccup would leave the tabs whose reconnect
   * fails without live updates until they reload.
   */
  private async stillAllowed(sessionId: string, listener: Pick<UserEntity, 'id' | 'role'>): Promise<boolean> {
    try {
      const current = await this.sessionService.findUser(sessionId);
      return current !== undefined && current.id === listener.id && current.role === listener.role && hasRole(current, ANY_ROLE);
    } catch (error) {
      this.logger.warn(`Change stream of user ${listener.id}: session check failed, kept open: ${errorMessage(error)}`);
      return true;
    }
  }
}
