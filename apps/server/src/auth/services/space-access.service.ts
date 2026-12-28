import { hasRole, highestRole, SPACE_ADMINS, type SpaceRole, type UserRole } from '@localess/shared';
import { Injectable } from '@nestjs/common';

import { isUuid } from '../../infra/database/id.js';
import type { UserEntity } from '../../shared/entities/user.entity.js';
import { SpaceMemberLookupRepository } from '../repositories/space-member-lookup.repository.js';

/** What a role in a space is decided from: the user and their global role. */
export type AccessUser = Pick<UserEntity, 'id' | 'role'>;

/**
 * The only code that turns a user into a role in a space (docs/server/architecture.md#auth): the higher of `users.role`,
 * their role in every space, and their `space_members` row in this one. Read on every request, so a change applies at
 * once. For an admin or a global space admin nothing is read: no space role is higher.
 */
@Injectable()
export class SpaceAccessService {
  constructor(private readonly spaceMemberLookupRepository: SpaceMemberLookupRepository) {}

  /** The user's role in the space; `null`: no access. An id that is not a UUID is a space without members. */
  async findRole(user: AccessUser, spaceId: string): Promise<UserRole | null> {
    if (hasRole(user, SPACE_ADMINS) || !isUuid(spaceId)) return user.role;
    return highestRole(user.role, await this.spaceMemberLookupRepository.findRole(spaceId, user.id));
  }

  /** The user's roles in single spaces, by space id; empty for whom none could add anything. */
  async findSpaceRoles(user: AccessUser): Promise<ReadonlyMap<string, SpaceRole>> {
    if (hasRole(user, SPACE_ADMINS)) return new Map();
    return new Map((await this.spaceMemberLookupRepository.findAll(user.id)).map(it => [it.spaceId, it.role]));
  }
}
