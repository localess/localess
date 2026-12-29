import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, or, type SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { backgroundJobs } from '../../infra/database/schema.js';

/** `background_jobs`: which instance runs a job, and how it last went. Every time is the database's: instances' clocks differ. */
@Injectable()
export class BackgroundJobRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Takes the job for `instance` until the lease ends; false while another run holds it. One statement, so only one can win. */
  async claim(name: string, instance: string, leaseMs: number): Promise<boolean> {
    const taken = { lockedBy: instance, lockedUntil: inMs(leaseMs), lastStartedAt: sql`now()` };
    const rows = await this.db
      .insert(backgroundJobs)
      .values({ name, ...taken })
      .onConflictDoUpdate({
        target: backgroundJobs.name,
        set: taken,
        setWhere: or(isNull(backgroundJobs.lockedUntil), lt(backgroundJobs.lockedUntil, sql`now()`)),
      })
      .returning({ name: backgroundJobs.name });
    return rows.length > 0;
  }

  /** Moves the end of the lease ahead; false when the job is no longer this instance's. */
  async extend(name: string, instance: string, leaseMs: number): Promise<boolean> {
    const rows = await this.db
      .update(backgroundJobs)
      .set({ lockedUntil: inMs(leaseMs) })
      .where(this.heldBy(name, instance))
      .returning({ name: backgroundJobs.name });
    return rows.length > 0;
  }

  /** Frees the job, with the error of a failed run; nothing when another instance has taken it over. */
  async release(name: string, instance: string, error: string | null): Promise<void> {
    await this.db
      .update(backgroundJobs)
      .set({ lockedBy: null, lockedUntil: null, lastFinishedAt: sql`now()`, lastError: error })
      .where(this.heldBy(name, instance));
  }

  private heldBy(name: string, instance: string): SQL | undefined {
    return and(eq(backgroundJobs.name, name), eq(backgroundJobs.lockedBy, instance));
  }
}

const inMs = (ms: number): SQL => sql`now() + ${`${ms} milliseconds`}::interval`;
