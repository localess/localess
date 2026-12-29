import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { newUuid } from '../../infra/database/id.js';
import { BackgroundJobRepository } from '../repositories/background-job.repository.js';
import { errorMessage } from '../utils/error-message.js';

const HOUR = 60 * 60 * 1000;
const HEARTBEAT_MS = 30_000;
/** An instance that crashed or lost the database keeps a job for this long, four missed heartbeats. */
const LEASE_MS = 4 * HEARTBEAT_MS;

export interface BackgroundJob {
  /** Its row in `background_jobs`. Renamed, it is another job. */
  name: string;
  /**
   * One run. It stops soon after `signal` aborts: the server is stopping, or another instance has taken the job over. What
   * it throws is logged and stored as the job's last error; the next run comes all the same.
   */
  run(signal: AbortSignal): Promise<unknown>;
}

/**
 * The jobs the server starts by itself (docs/server/architecture.md#background-jobs): each runs at start, then every hour,
 * on one instance at a time over all that share the database. An instance claims the job's row in `background_jobs`
 * for a short lease and extends it while the job runs; a crashed one stops extending, so another takes over.
 */
@Injectable()
export class BackgroundJobService implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown {
  private readonly logger = new Logger(BackgroundJobService.name);
  /** New at every start: a restarted server doesn't take the lease of its former self for its own. */
  private readonly instance = newUuid();
  private readonly jobs = new Map<string, BackgroundJob>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly retries = new Map<string, NodeJS.Timeout>();
  private readonly stopping = new AbortController();
  /** Shorter in tests. */
  heartbeatMs = HEARTBEAT_MS;
  leaseMs = LEASE_MS;

  constructor(private readonly backgroundJobRepository: BackgroundJobRepository) {}

  /** Called from `onModuleInit`, before any job starts. */
  register(job: BackgroundJob): void {
    if (this.jobs.has(job.name)) throw new Error(`The background job '${job.name}' is registered twice`);
    this.jobs.set(job.name, job);
  }

  onApplicationBootstrap(): void {
    this.kickAll();
  }

  @Interval('background-jobs', HOUR)
  hourly(): void {
    this.kickAll();
  }

  /** Starts a run without waiting for it, unless this instance is on it already. */
  kick(name: string): void {
    const job = this.jobs.get(name);
    if (!job) throw new Error(`No background job '${name}'`);
    if (this.running.has(name) || this.stopping.signal.aborted) return;
    clearTimeout(this.retries.get(name));
    this.retries.delete(name);
    const run = this.run(job)
      .catch(error => this.logger.error(`Background job ${name}: ${errorMessage(error)}`))
      .finally(() => this.running.delete(name));
    this.running.set(name, run);
  }

  /** Resolves when no job runs on this instance (tests, shutdown). */
  async whenIdle(): Promise<void> {
    while (this.running.size) await Promise.all(this.running.values());
  }

  /** Told before HTTP closes, so a long job is already ending meanwhile. */
  beforeApplicationShutdown(): void {
    this.stopping.abort();
    for (const timer of this.retries.values()) clearTimeout(timer);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.whenIdle();
  }

  private kickAll(): void {
    for (const name of this.jobs.keys()) this.kick(name);
  }

  private async run(job: BackgroundJob): Promise<void> {
    if (!(await this.backgroundJobRepository.claim(job.name, this.instance, this.leaseMs))) {
      this.retryLater(job.name);
      return;
    }
    const lost = new AbortController();
    const heartbeat = setInterval(() => {
      this.backgroundJobRepository.extend(job.name, this.instance, this.leaseMs).then(
        held => {
          if (!held) lost.abort();
        },
        // The database is away for a moment, or for so long that the next heartbeat finds the job taken over.
        error => this.logger.warn(`Background job ${job.name}: the heartbeat failed: ${errorMessage(error)}`),
      );
    }, this.heartbeatMs);
    let failure: string | null = null;
    try {
      await job.run(AbortSignal.any([this.stopping.signal, lost.signal]));
    } catch (error) {
      failure = errorMessage(error);
      this.logger.error(`Background job ${job.name} failed: ${failure}`);
    } finally {
      clearInterval(heartbeat);
    }
    await this.backgroundJobRepository.release(job.name, this.instance, failure);
  }

  /**
   * Another run holds the job. It may be one that crashed, so this one asks again once that lease would be over: an instance
   * that runs for less than an hour at a time (started on request) must not miss every run.
   */
  private retryLater(name: string): void {
    if (this.stopping.signal.aborted) return;
    this.retries.set(name, setTimeout(() => this.kick(name), this.leaseMs).unref());
  }
}
