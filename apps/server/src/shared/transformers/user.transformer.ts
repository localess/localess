import type { SpaceMember, User } from '@localess/shared';

import type { SpaceMemberSelect } from '../entities/space-member.entity.js';
import type { UserEntity } from '../entities/user.entity.js';
import type { UserWithSignIn } from '../queries/user.query.js';
import { toSpace } from './space.transformer.js';

/**
 * A user as the App API answers it: the row, with `hasPassword` and `passwordChangeRequired` when read `with: USER_SIGN_IN`,
 * and `spaceMembers` when the query loaded them.
 */
export function toUser(user: (UserEntity | UserWithSignIn) & { spaceMembers?: SpaceMemberSelect[] | null }): User {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    ...(user.displayName ? { displayName: user.displayName } : {}),
    ...(user.photoUrl ? { photoUrl: user.photoUrl } : {}),
    disabled: user.disabled,
    ...(user.role ? { role: user.role } : {}),
    ...('credential' in user
      ? {
          hasPassword: user.credential != null,
          ...(user.credential?.passwordChangeRequired ? { passwordChangeRequired: true } : {}),
        }
      : {}),
    ...(user.spaceMembers ? { spaceMembers: user.spaceMembers.map(toSpaceMember) } : {}),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function toSpaceMember(entity: SpaceMemberSelect): SpaceMember {
  return {
    spaceId: entity.spaceId,
    userId: entity.userId,
    role: entity.role,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
    ...(entity.space ? { space: toSpace(entity.space) } : {}),
  };
}
