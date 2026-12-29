import { hasRole, highestRole, SPACE_ADMINS, type Token, type TokenCreator, type TokenType } from '@localess/shared';

import type { TokenSelect } from '../entities/token.entity.js';
import type { UserSelect } from '../entities/user.entity.js';

/** Their role in the token's space: the higher of the global one and the one of their row there (`spaceMembers` of that space). */
function toTokenCreator(user: UserSelect, spaceId: string): TokenCreator {
  const role = highestRole(user.role, user.spaceMembers?.find(it => it.spaceId === spaceId)?.role);
  return {
    id: user.id,
    email: user.email,
    ...(user.displayName ? { displayName: user.displayName } : {}),
    disabled: user.disabled,
    spaceAdmin: hasRole({ role }, SPACE_ADMINS),
  };
}

/**
 * A token as the App API returns it (space admins only): no hash, no `spaceId`; a management token has no `token`
 * (it is shown once, by the create and regenerate answers), and no `cacheTtl` when it uses the default.
 * `createdBy` when the query loaded it and the user still exists.
 */
export function toToken(entity: TokenSelect): Token {
  const token: Token = {
    id: entity.id,
    type: entity.type as TokenType,
    name: entity.name,
    hint: entity.hint,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
  if (entity.token !== null) token.token = entity.token;
  if (entity.cacheTtl !== null) token.cacheTtl = entity.cacheTtl;
  if (entity.createdBy) token.createdBy = toTokenCreator(entity.createdBy, entity.spaceId);
  return token;
}
