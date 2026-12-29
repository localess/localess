import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { APP_CONFIG, type AppConfig } from '../../../infra/config/config.js';
import { STORAGE_DRIVER, type StorageDriver } from '../../../infra/storage/storage.driver.js';
import type { AssetEntity } from '../../../shared/entities/asset.entity.js';
import { ASSET_METADATA_VERSION, AssetMetadataService } from '../../../shared/services/asset-metadata.service.js';
import { errorMessage } from '../../../shared/utils/error-message.js';
import { type AssetCursor, AssetMetadataRepository } from '../repositories/asset-metadata.repository.js';
import { originalKey } from '../utils/storage-keys.js';

const HOUR = 60 * 60 * 1000;
/** A file that could not be tried is left alone after this many runs, until a restart: each try may download it. */
const MAX_TRIES = 3;
/** So many failures in a row are not the files' fault: the run stops, and the next one starts over. */
const MAX_FAILURES_IN_A_ROW = 5;

/**
 * Whether the file was really read. A damaged one is no error: it comes back as some other format, without dimensions or
 * duration, and must not replace what is known. An SVG may have no size of its own.
 */
function isRead(metadata: Record<string, unknown>): boolean {
  return metadata['format'] === 'svg' || metadata['width'] !== undefined || metadata['duration'] !== undefined;
}

/**
 * Reads the metadata of images and videos again when this build extracts it differently (`ASSET_METADATA_VERSION`), and
 * once for those Firebase had read. At start, then every hour; it finds nothing unless the version was raised or
 * assets were imported. One file at a time, over all instances; a run cut off goes on at the next one. Only the metadata
 * changes: a caption in the file does not come back into an alt text someone removed.
 */
@Injectable()
export class AssetMetadataRefreshService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(AssetMetadataRefreshService.name);
  private readonly tries = new Map<string, number>();
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly assetMetadataRepository: AssetMetadataRepository,
    private readonly assetMetadataService: AssetMetadataService,
  ) {}

  onApplicationBootstrap(): void {
    this.kick();
  }

  @Interval('asset-metadata-refresh', HOUR)
  hourly(): void {
    this.kick();
  }

  /** Starts a run without waiting for it, unless one is running or this instance runs no background work. */
  kick(): void {
    if (!this.config.taskWorker || this.running || this.stopped) return;
    this.running = this.refresh()
      .catch(error => this.logger.error(`Asset metadata refresh failed: ${errorMessage(error)}`))
      .finally(() => (this.running = undefined));
  }

  /** Resolves when no run is going (tests, shutdown). */
  async whenIdle(): Promise<void> {
    while (this.running) await this.running;
  }

  /** The file being read is finished first. */
  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    await this.whenIdle();
  }

  /** One run over every outdated image and video. */
  private async refresh(): Promise<void> {
    const counts = { updated: 0, unchanged: 0, kept: 0, failed: 0 };
    let failures = 0;
    /** The space whose assets changed since its last event: told once the run leaves it. */
    let changed: string | undefined;
    let cursor: AssetCursor | undefined;
    const tell = async () => {
      if (changed) await this.assetMetadataRepository.refreshed(changed);
      changed = undefined;
    };
    try {
      while (!this.stopped && failures < MAX_FAILURES_IN_A_ROW) {
        const asset = await this.assetMetadataRepository.next(ASSET_METADATA_VERSION, cursor, async it => {
          if ((this.tries.get(it.id) ?? 0) >= MAX_TRIES) return undefined;
          let metadata: Record<string, unknown> | null;
          try {
            metadata = await this.read(it);
          } catch (error) {
            this.logger.warn(`Could not read the file of ${label(it)}, tried again later: ${errorMessage(error)}`);
            this.tries.set(it.id, (this.tries.get(it.id) ?? 0) + 1);
            counts.failed++;
            failures++;
            return undefined;
          }
          this.tries.delete(it.id);
          failures = 0;
          if (!metadata) counts.kept++;
          else if (isDeepStrictEqual(metadata, it.metadata)) counts.unchanged++;
          else {
            if (changed !== it.spaceId) await tell();
            changed = it.spaceId;
            counts.updated++;
          }
          return metadata ?? it.metadata;
        });
        if (!asset) break;
        cursor = { spaceId: asset.spaceId, id: asset.id };
      }
    } finally {
      await tell();
    }
    if (counts.updated + counts.unchanged + counts.kept + counts.failed === 0) return;
    this.logger.log(
      `Asset metadata read again (version ${ASSET_METADATA_VERSION}): ${counts.updated} updated, ${counts.unchanged} unchanged, ` +
        `${counts.kept} kept (file missing or damaged), ${counts.failed} to try again`,
    );
  }

  /** The file's metadata; null when it is missing or damaged, so the asset keeps what it has. Throws when it could not be tried. */
  private async read(asset: AssetEntity): Promise<Record<string, unknown> | null> {
    const key = asset.originalName && originalKey(asset.spaceId, asset.id, asset.originalName);
    if (!key || !(await this.storage.stat(key))) {
      this.logger.warn(`${label(asset)} has no stored file: its metadata stays as it is`);
      return null;
    }
    const { metadata, version } = await this.assetMetadataService.extract(key, asset.type ?? '', asset.alt);
    if (version === undefined) throw new Error('the metadata could not be extracted');
    if (metadata && isRead(metadata)) return metadata;
    this.logger.warn(`${label(asset)} is damaged: its metadata stays as it is`);
    return null;
  }
}

/** The asset in a log line: its ids and stored name. */
const label = (asset: AssetEntity): string => `${asset.originalName ?? 'asset'} (space ${asset.spaceId}, asset ${asset.id})`;
