import type { Database } from './database.module.js';

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * How a repository method runs its work (docs/server/architecture.md#transactions): in its own transaction, or, given
 * the caller's `tx`, as a savepoint inside it, so an action across repositories commits or rolls back as a whole.
 */
export function transaction<T>(db: Database, tx: Transaction | undefined, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return (tx ?? db).transaction(work);
}

type PgError = { code?: string; constraint?: string };

/**
 * Whether `error` is Postgres' unique violation (23505), as drizzle throws it (wrapped in `cause`) or pg does; of the
 * index or constraint `constraint` when given.
 */
export const isUniqueViolation = (error: unknown, constraint?: string): boolean => {
  const pg = [(error as { cause?: PgError })?.cause, error as PgError].find(it => it?.code === '23505');
  return Boolean(pg) && (constraint === undefined || pg?.constraint === constraint);
};

/** The unique index on `lower(users.email)`: an email is one user's, whatever its case. */
export const USERS_EMAIL_INDEX = 'users_email_idx';
