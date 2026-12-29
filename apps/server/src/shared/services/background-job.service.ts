import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { newUuid } from '../../infra/database/id.js';
import { BackgroundJobRepository } from '../repositories/background-job.repository.js';
import { errorMessage } from '../utils/error-message.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export interface BackgroundJob {
  /** Its row in `background_jobs`. Renamed, it is another job. */
  name: string;
  /** From the start of one run to the next, over all instances; an hour unless set. */
  everyMs?: number;
  /**
   * One run. It stops soon after `signal` aborts: the server is stopping, or another instance has claimed a run. What it
   * throws is logged and stored as the job's last error; the next run comes all the same.
   */
  run(signal: AbortSignal): Promise<unknown>;
}

/**
 * The jobs the server starts by itself (docs/server/architecture.md#background-jobs), each once an hour (or in its own
 * interval) over all instances that share the database. `background_jobs.next_run_at` says when a job is due. Every instance waits for that moment; the
 * first one there claims the run by moving `next_run_at` ahead, and the others wait for the new time.
 */
@Injectable()
export class BackgroundJobService implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown {
  private readonly logger = new Logger(BackgroundJobService.name);
  /** New at every start. */
  private readonly instance = newUuid();
  private readonly jobs = new Map<string, BackgroundJob>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly stopping = new AbortController();
  /** A run that takes longer moves the next one on this often, so it never starts beside this one. Shorter in tests. */
  postponeMs = 10 * MINUTE;

  constructor(private readonly backgroundJobRepository: BackgroundJobRepository) {}

  /** Called from `onModuleInit`, before any job starts. */
  register(job: BackgroundJob): void {
    if (this.jobs.has(job.name)) throw new Error(`The background job '${job.name}' is registered twice`);
    this.jobs.set(job.name, job);
  }

  onApplicationBootstrap(): void {
    for (const job of this.jobs.values()) this.check(job);
  }

  /** Resolves when no job runs on this instance (tests, shutdown). */
  async whenIdle(): Promise<void> {
    while (this.running.size) await Promise.all(this.running.values());
  }

  /** Told before HTTP closes, so a long job is already ending meanwhile. */
  beforeApplicationShutdown(): void {
    this.stopping.abort();
    for (const timer of this.timers.values()) clearTimeout(timer);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.whenIdle();
  }

  /** Runs the job if it is due and no other instance was first, then waits for its next time. */
  private check(job: BackgroundJob): void {
    const checked = this.runIfDue(job)
      .catch(error => {
        this.logger.error(`Background job ${job.name}: ${errorMessage(error)}`);
        return this.postponeMs;
      })
      .then(dueIn => {
        this.running.delete(job.name);
        if (this.stopping.signal.aborted) return;
        // A second at least: a timer may fire a moment before the database's clock is there.
        this.timers.set(job.name, setTimeout(() => this.check(job), Math.max(dueIn, 1000)).unref());
      });
    this.running.set(job.name, checked);
  }

  /** How long until the job is due again. */
  private async runIfDue(job: BackgroundJob): Promise<number> {
    if (await this.backgroundJobRepository.claim(job.name, this.instance, this.heldMs(job))) await this.run(job);
    return this.backgroundJobRepository.findDueIn(job.name);
  }

  private async run(job: BackgroundJob): Promise<void> {
    const lost = new AbortController();
    const postpone = setInterval(() => {
      this.backgroundJobRepository.postpone(job.name, this.instance, this.heldMs(job)).then(
        claimed => {
          if (!claimed) lost.abort();
        },
        error => this.logger.warn(`Background job ${job.name}: the next run could not be moved: ${errorMessage(error)}`),
      );
    }, this.postponeMs);
    let failure: string | null = null;
    try {
      await job.run(AbortSignal.any([this.stopping.signal, lost.signal]));
    } catch (error) {
      failure = errorMessage(error);
      this.logger.error(`Background job ${job.name} failed: ${failure}`);
    } finally {
      clearInterval(postpone);
    }
    // Stopped in the middle: the next server to start goes on at once. One that runs on request may be up for minutes only.
    await this.backgroundJobRepository.finish(job.name, this.instance, failure, this.stopping.signal.aborted ? 0 : everyMs(job));
  }

  /** How far ahead the next run is while this one goes on: past the next postponing, also for a job that runs every few minutes. */
  private heldMs(job: BackgroundJob): number {
    return Math.max(everyMs(job), 2 * this.postponeMs);
  }
}

const everyMs = (job: BackgroundJob): number => job.everyMs ?? HOUR;
