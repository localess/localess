import { Controller, MessageEvent, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';

import { SignedIn } from '../../../auth/decorators.js';
import { CurrentSessionId, CurrentUser } from '../../../auth/request-context.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { EventStreamService } from '../services/event-stream.service.js';

/**
 * Server-sent change events outside spaces (`new EventSource('/api/app/events')`, cookie-authenticated): spaces
 * created, changed or deleted, and users. A space's own data: `SpaceEventController`. The client refetches whatever an
 * event names. Any signed-in user: each hears only of the spaces they may open and of their own account, so access given
 * to a user without any reaches them at once. The stream ends when the session's access changes (`EventStreamService`).
 */
@Controller('api/app/events')
export class EventController {
  constructor(private readonly eventStreamService: EventStreamService) {}

  @Sse()
  @SignedIn()
  findAll(@CurrentUser() user: UserEntity, @CurrentSessionId() sessionId: string): Promise<Observable<MessageEvent>> {
    return this.eventStreamService.findGlobal(user, sessionId);
  }
}
