import { hasRole, TASK_KIND_ROLES, type TaskKind, type UserRole } from '@localess/shared';
import { ForbiddenException } from '@nestjs/common';

/** Creating or deleting a task needs, in its space, one of the roles its kind names (`TASK_KIND_ROLES`, `@localess/shared`). */
export function assertCanManage(role: UserRole, kind: string): void {
  const roles = TASK_KIND_ROLES[kind as TaskKind] as (typeof TASK_KIND_ROLES)[TaskKind] | undefined;
  if (!roles || !hasRole({ role }, roles)) throw new ForbiddenException();
}
