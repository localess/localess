import type { backgroundJobs } from '../../infra/database/schema.js';

/** A job the server starts by itself: when it runs next and how it last went. A `background_jobs` row. */
export type BackgroundJobEntity = typeof backgroundJobs.$inferSelect;
/** A `background_jobs` row to insert (defaults left out). */
export type BackgroundJobInsertEntity = typeof backgroundJobs.$inferInsert;

/** The row (`background_jobs` has no relations). */
export type BackgroundJobSelect = BackgroundJobEntity;
