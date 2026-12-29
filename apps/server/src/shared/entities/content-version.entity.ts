import type { contentVersions } from '../../infra/database/schema.js';
import type { SpaceSelect } from './space.entity.js';

/** When what the CDN serves for a space's documents last changed (their `cv`), per version. A `content_versions` row. */
export type ContentVersionEntity = typeof contentVersions.$inferSelect;
/** A `content_versions` row to insert (defaults left out). */
export type ContentVersionInsertEntity = typeof contentVersions.$inferInsert;

/** The row with its relations (`infra/database/relations.ts`), each present when the query asked for it (`with`). */
export type ContentVersionSelect = ContentVersionEntity & {
  space?: SpaceSelect | null;
};
