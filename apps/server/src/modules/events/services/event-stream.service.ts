import type { SpaceRole, UserRole } from '@localess/shared';
import { Injectable, Logger, MessageEvent } from '@nestjs/common';
import { endWith, filter, from, ignoreElements, interval, map, merge, Observable, share, switchMap, take, takeUntil } from 'rxjs';

import { SessionService } from '../../../auth/services/session.service.js';
import { SpaceAccessService } from '../../../auth/services/space-access.service.js';
import { type ChangeEvent, EventService } from '../../../infra/events/event.service.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { errorMessage } from '../../../shared/utils/error-message.js';
import { canReceive, isGlobal, isInSpace, type Listener } from '../utils/event-access.js';

const HEARTBEAT_MS = 25_000;

const NO_SPACE_ROLES: ReadonlyMap<string, SpaceRole> = new Map();

const sameRoles = (a: ReadonlyMap<string, SpaceRole>, b: ReadonlyMap<string, SpaceRole>): boolean =>
  a.size === b.size && [...a].every(([spaceId, role]) => b.get(spaceId) === role);

/**
 * The App API's two change streams: the global one (spaces, users) and one per space (everything in it). Each user gets
 * only the events for data they may read (`canReceive`, with the roles they had when connecting: on a space's stream the
 * role in that space, on the global one the global role and the one in each space). A stream outlives no change of that
 * access: it checks its session on every heartbeat and at once on an event about its own user, and ends when the session is
 * gone (signed out, revoked, expired), the user is disabled or deleted, or one of those roles changed. The browser's
 * EventSource then reconnects: with the new role (and resyncs), or gets 401 and stops. The heartbeat also keeps proxies
 * from closing idle streams. On shutdown every stream ends; the browser then connects to the next instance.
 */
@Injectable()
export class EventStreamService {
  private readonly logger = new Logger(EventStreamService.name);
  /** How often a stream sends a heartbeat and checks its session (tests shorten it). */
  heartbeatMs = HEARTBEAT_MS;

  constructor(
    private readonly eventService: EventService,
    private readonly sessionService: SessionService,
    private readonly spaceAccessService: SpaceAccessService,
  ) {}

  /** Changes outside spaces: the spaces themselves (the space lists) and users. For any user, without a role too. */
  async findGlobal(user: UserEntity, sessionId: string): Promise<Observable<MessageEvent>> {
    const listener = { id: user.id, role: user.role, spaceRoles: await this.spaceAccessService.findSpaceRoles(user) };
    const unchanged = async (current: UserEntity) =>
      current.role === listener.role && sameRoles(await this.spaceAccessService.findSpaceRoles(current), listener.spaceRoles);
    return this.messages(listener, sessionId, isGlobal, unchanged);
  }

  /**
   * Everything that changes in the space, the space itself included (the controller's pipe checked it exists), for a user
   * with `role` there.
   */
  findSpace(user: UserEntity, role: UserRole, sessionId: string, spaceId: string): Observable<MessageEvent> {
    const listener = { id: user.id, role, spaceRoles: NO_SPACE_ROLES };
    const unchanged = async (current: UserEntity) => (await this.spaceAccessService.findRole(current, spaceId)) === role;
    return this.messages(listener, sessionId, event => isInSpace(event, spaceId), unchanged);
  }

  private messages(
    listener: Listener,
    sessionId: string,
    scope: (event: ChangeEvent) => boolean,
    unchanged: (current: UserEntity) => Promise<boolean>,
  ): Observable<MessageEvent> {
    const events = this.eventService.stream();
    const heartbeat = interval(this.heartbeatMs).pipe(share());
    const accessChanged = merge(heartbeat, events.pipe(filter(event => event.entity === 'users' && event.id === listener.id))).pipe(
      // A newer trigger replaces a check still running: that one may have read the session before the change it comes
      // from was committed, so only the latest answer counts.
      switchMap(() => from(this.stillAllowed(sessionId, listener.id, unchanged))),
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
   * Whether the session still stands with the access the stream was opened with (`unchanged`). A failed check keeps the stream (and is
   * tried again at the next heartbeat): ending every stream on a database hiccup would leave the tabs whose reconnect
   * fails without live updates until they reload.
   */
  private async stillAllowed(sessionId: string, userId: string, unchanged: (current: UserEntity) => Promise<boolean>): Promise<boolean> {
    try {
      const current = await this.sessionService.findUser(sessionId);
      return current !== undefined && current.id === userId && (await unchanged(current));
    } catch (error) {
      this.logger.warn(`Change stream of user ${userId}: session check failed, kept open: ${errorMessage(error)}`);
      return true;
    }
  }
}
