import { type AnyColumn, type SQL, sql } from 'drizzle-orm';

/** `importing` while a space's import from Firebase runs, `failed` once it failed; null otherwise. */
export type SpaceImportStatus = 'importing' | 'failed';

/** The import status from a `firebase_imports.status` column (null: no row, or finished), as SQL. */
export const importStatusOf = (status: AnyColumn): SQL<SpaceImportStatus | null> =>
  sql<SpaceImportStatus | null>`case ${status} when 'running' then 'importing' when 'failed' then 'failed' end`;
