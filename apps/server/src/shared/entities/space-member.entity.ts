import type { spaceMembers } from '../../infra/database/schema.js';
import type { SpaceSelect } from './space.entity.js';
import type { UserSelect } from './user.entity.js';

/** A user's role in one space, on top of `users.role`: the higher one applies. A `space_members` row. */
export type SpaceMemberEntity = typeof spaceMembers.$inferSelect;
/** A `space_members` row to insert (defaults left out). */
export type SpaceMemberInsertEntity = typeof spaceMembers.$inferInsert;

/** The row with its relations (`infra/database/relations.ts`), each present when the query asked for it (`with`). */
export type SpaceMemberSelect = SpaceMemberEntity & {
  space?: SpaceSelect | null;
  user?: UserSelect | null;
};
