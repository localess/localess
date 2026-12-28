import type { Transaction } from '../../infra/database/transaction.js';
import type { EventService } from '../../infra/events/event.service.js';
import type { SpaceMemberEntity } from '../entities/space-member.entity.js';

/*
 * A user's role in a space is written from two places: Space Settings → Members (the spaces module) and Admin → Users (the
 * users module). Whoever writes it says so in the same transaction, to two audiences: a global `users` event for the user
 * (their own streams end and reconnect with the new access, Admin → Users reads them again) and a `space_members` event
 * in the space (the Members tab, for its Space Admins: they don't hear other users' `users` events).
 */
export async function publishSpaceMember(
  events: EventService,
  { spaceId, userId }: Pick<SpaceMemberEntity, 'spaceId' | 'userId'>,
  op: 'created' | 'updated' | 'deleted',
  tx: Transaction,
): Promise<void> {
  await events.publish({ spaceId: null, entity: 'users', id: userId, op: 'updated' }, tx);
  await events.publish({ spaceId, entity: 'space_members', id: userId, op }, tx);
}
