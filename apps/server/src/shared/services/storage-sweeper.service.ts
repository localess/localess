import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { STORAGE_DRIVER, type StorageDriver } from '../../infra/storage/storage.driver.js';
import { StorageDeletionRepository } from '../repositories/storage-deletion.repository.js';
import { errorMessage } from '../utils/error-message.js';
import { BackgroundJobService } from './background-job.service.js';

const HOUR = 60 * 60 * 1000;
/** So many failures in a row: the storage is out of reach, and the sweep leaves the rest to a later one. */
const MAX_FAILURES_IN_A_ROW = 5;
/** After the 1st, 2nd, 3rd failure, then every 6 hours. */
const RETRY_MS = [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000, 6 * HOUR];

/**
 * Deletes the stored files queued in `storage_deletions` (shared/data-rules/storage-deletions.ts), one prefix at a
 * time. A delete kicks a sweep on its own instance right after its commit, so files normally go at once; the background job
 * takes what a crash, a restart or a failure left behind. Both, and several instances, may sweep at the same time: the row lock
 * keeps two sweeps from taking the same entry.
 */
@Injectable()
export class StorageSweeperService implements OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown {
  private readonly logger = new Logger(StorageSweeperService.name);
  private running: Promise<void> | undefined;
  private again = false;
  private readonly stopping = new AbortController();

  constructor(
    private readonly storageDeletionRepository: StorageDeletionRepository,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly backgroundJobService: BackgroundJobService,
  ) {}

  onModuleInit(): void {
    this.backgroundJobService.register({ name: 'storage-sweep', run: signal => this.sweep(signal) });
  }

  /** Starts a sweep without waiting for it; one already running sweeps once more when it is done. */
  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.sweep(this.stopping.signal).catch(error => this.logger.error(`Storage sweep failed: ${error}`));
      } while (this.again && !this.stopping.signal.aborted);
    })().finally(() => (this.running = undefined));
  }

  /** Resolves when no kicked sweep is running (tests, shutdown). */
  async whenIdle(): Promise<void> {
    while (this.running) await this.running;
  }

  /** A sweep of thousands of files must not hold up the shutdown: the job goes on with the rest. */
  beforeApplicationShutdown(): void {
    this.stopping.abort();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.whenIdle();
  }

  /** Every due entry, one at a time, until `signal` aborts; how many were taken. */
  async sweep(signal?: AbortSignal): Promise<number> {
    let taken = 0;
    let failures = 0;
    while (failures < MAX_FAILURES_IN_A_ROW && !signal?.aborted) {
      let failure: { prefix: string; attempts: number; error: unknown } | undefined;
      const found = await this.storageDeletionRepository
        .next(async (entry, owned) => {
          // Its asset (or space) exists again: the files are live, only the entry goes.
          if (owned) return;
          try {
            await this.storage.deletePrefix(entry.prefix);
          } catch (error) {
            failure = { prefix: entry.prefix, attempts: entry.attempts, error };
            throw error;
          }
        })
        .catch(error => {
          if (!failure) throw error;
          return true;
        });
      if (!found) break;
      taken++;
      failures = failure ? failures + 1 : 0;
      if (failure) {
        const message = errorMessage(failure.error);
        this.logger.warn(`Could not delete stored files under ${failure.prefix} (attempt ${failure.attempts + 1}): ${message}`);
        await this.storageDeletionRepository.failed(failure.prefix, message, RETRY_MS[Math.min(failure.attempts, RETRY_MS.length - 1)]);
      }
    }
    return taken;
  }
}
