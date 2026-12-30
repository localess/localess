import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lte, type SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { backgroundJobs } from '../../infra/database/schema.js';

/** `background_jobs`: when each job runs next, and how it last went. Every time is the database's: instances' clocks differ. */
@Injectable()
export class BackgroundJobRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Takes the run that is due, by moving the next one `everyMs` ahead; false when none is due. One statement, so of several
   * instances only the first gets it.
   */
  async claim(name: string, instance: string, everyMs: number): Promise<boolean> {
    const claimed = { claimedBy: instance, nextRunAt: inMs(everyMs), lastStartedAt: sql`now()` };
    const rows = await this.db
      .insert(backgroundJobs)
      .values({ name, ...claimed })
      .onConflictDoUpdate({ target: backgroundJobs.name, set: claimed, setWhere: lte(backgroundJobs.nextRunAt, sql`now()`) })
      .returning({ name: backgroundJobs.name });
    return rows.length > 0;
  }

  /** The run goes on: the next one is `everyMs` from now. False when another instance has claimed one meanwhile. */
  async postpone(name: string, instance: string, everyMs: number): Promise<boolean> {
    const rows = await this.db
      .update(backgroundJobs)
      .set({ nextRunAt: inMs(everyMs) })
      .where(this.claimedBy(name, instance))
      .returning({ name: backgroundJobs.name });
    return rows.length > 0;
  }

  /**
   * The run is over, with its error when it failed. The next one is `withinMs` from now at the latest (0: at once, the run was
   * cut off): it may have been held further ahead. Nothing when another instance has claimed a run meanwhile.
   */
  async finish(name: string, instance: string, error: string | null, withinMs: number): Promise<void> {
    await this.db
      .update(backgroundJobs)
      .set({ lastFinishedAt: sql`now()`, lastError: error, nextRunAt: sql`least(${backgroundJobs.nextRunAt}, ${inMs(withinMs)})` })
      .where(this.claimedBy(name, instance));
  }

  /** How long until the next run, in milliseconds; 0 when it is due. */
  async findDueIn(name: string): Promise<number> {
    const [row] = await this.db
      .select({ ms: sql<number>`greatest(0, extract(epoch from ${backgroundJobs.nextRunAt} - now()) * 1000)::float8` })
      .from(backgroundJobs)
      .where(eq(backgroundJobs.name, name));
    return row?.ms ?? 0;
  }

  private claimedBy(name: string, instance: string): SQL | undefined {
    return and(eq(backgroundJobs.name, name), eq(backgroundJobs.claimedBy, instance));
  }
}

const inMs = (ms: number): SQL => sql`now() + ${`${ms} milliseconds`}::interval`;
