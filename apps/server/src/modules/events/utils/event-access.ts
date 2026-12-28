import {
  ADMINS,
  ANY_ROLE,
  hasRole,
  highestRole,
  SPACE_ADMINS,
  type SpaceRole,
  TASK_KIND_ROLES,
  type TaskKind,
  type UserRole,
} from '@localess/shared';

import type { ChangeEvent } from '../../../infra/events/event.service.js';

/** Who listens on a change stream, with the access they had when it was opened. */
export interface Listener {
  id: string;
  /** On the global stream the global role, on a space's stream the role in that space. */
  role: UserRole | null;
  /** Their roles in single spaces, by space id; empty on a space's stream (`role` says it all). */
  spaceRoles: ReadonlyMap<string, SpaceRole>;
}

/**
 * Who may hear about a change in a space: the roles of the endpoint that reads the entity (`@RequireRole`), checked
 * against the listener's role in that space. Keep in step with the controllers. An entity missing here reaches admins
 * only, so a new one fails closed.
 */
const READ_ROLES: Record<string, readonly UserRole[]> = {
  spaces: ANY_ROLE,
  contents: ANY_ROLE,
  schemas: ANY_ROLE,
  assets: ANY_ROLE,
  translations: ANY_ROLE,
  tokens: SPACE_ADMINS,
  webhooks: SPACE_ADMINS,
  webhook_logs: SPACE_ADMINS,
  space_members: SPACE_ADMINS,
};

/** Whether `listener` may receive `event` on a change stream. */
export function canReceive(listener: Listener, event: ChangeEvent): boolean {
  // Everyone hears about their own account, without any role too: access given to them reaches their UI.
  if (event.entity === 'users') return event.id === listener.id || hasRole(listener, ADMINS);
  // Which integrations are on (Translate buttons, the Unsplash picker), never a value: whoever opens any space.
  if (event.entity === 'integrations') return hasRole(listener, ANY_ROLE) || listener.spaceRoles.size > 0;
  // The space the event is in, or, for a `spaces` event, about.
  const spaceId = event.entity === 'spaces' ? event.id : event.spaceId;
  if (!spaceId) return hasRole(listener, ADMINS);
  const user = { role: highestRole(listener.role, listener.spaceRoles.get(spaceId)) };
  if (!hasRole(user, ANY_ROLE)) return false;
  // A task's row and progress: every role, so a screen tells everyone a task is about to change its data (`GET …/tasks/active`).
  if (event.entity === 'tasks') return true;
  // A task's logs: the roles that may start its kind, as their reads; no kind: admins.
  if (event.entity === 'task_logs') {
    const roles = event.kind ? TASK_KIND_ROLES[event.kind as TaskKind] : undefined;
    return hasRole(user, roles ?? ADMINS);
  }
  return hasRole(user, READ_ROLES[event.entity] ?? ADMINS);
}

/** On the global stream: changes outside spaces (spaces themselves, users). */
export function isGlobal(event: ChangeEvent): boolean {
  return event.spaceId === null;
}

/**
 * On the stream of `spaceId`: everything that changes in the space, the space itself included (its name, locales and
 * environments are published outside spaces, as a `spaces` event, so the space lists hear them too).
 */
export function isInSpace(event: ChangeEvent, spaceId: string): boolean {
  return event.spaceId === spaceId || (event.spaceId === null && event.entity === 'spaces' && event.id === spaceId);
}
