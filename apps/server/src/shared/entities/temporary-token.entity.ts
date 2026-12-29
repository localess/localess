import type { temporaryTokens } from '../../infra/database/schema.js';
import type { SpaceSelect } from './space.entity.js';
import type { UserSelect } from './user.entity.js';

/** What the links a user opens from the app into the CDN API carry, for an hour. A `temporary_tokens` row. */
export type TemporaryTokenEntity = typeof temporaryTokens.$inferSelect;
/** A `temporary_tokens` row to insert (defaults left out). */
export type TemporaryTokenInsertEntity = typeof temporaryTokens.$inferInsert;

/** The row with its relations (`infra/database/relations.ts`), each present when the query asked for it (`with`). */
export type TemporaryTokenSelect = TemporaryTokenEntity & {
  space?: SpaceSelect | null;
  user?: UserSelect | null;
};
