import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { STORAGE_DRIVER, type StorageDriver } from '../../../infra/storage/storage.driver.js';
import type { AssetEntity } from '../../../shared/entities/asset.entity.js';
import { ASSET_METADATA_VERSION, AssetMetadataService } from '../../../shared/services/asset-metadata.service.js';
import { BackgroundJobService } from '../../../shared/services/background-job.service.js';
import { errorMessage } from '../../../shared/utils/error-message.js';
import { type AssetCursor, AssetMetadataRepository } from '../repositories/asset-metadata.repository.js';
import { originalKey } from '../utils/storage-keys.js';

/** A file that could not be read this often keeps the metadata it has until the next version: each try may download it. */
const MAX_TRIES = 3;
/** So many failures in a row may not be the files' fault: the run stops, and the next one begins with files not tried yet. */
const MAX_FAILURES_IN_A_ROW = 5;

interface Reading {
  /** What the file says. Absent when the asset keeps what it has. */
  metadata?: Record<string, unknown>;
  /** The file could not be read: `later` for another try, `forGood` when that was the last one. */
  failed?: 'later' | 'forGood';
}

/**
 * Whether the file was really read. A damaged one is no error: it comes back as some other format, without dimensions or
 * duration, and must not replace what is known. An SVG may have no size of its own.
 */
function isRead(metadata: Record<string, unknown>): boolean {
  return metadata['format'] === 'svg' || metadata['width'] !== undefined || metadata['duration'] !== undefined;
}

/**
 * Reads the metadata of images and videos again when this build extracts it differently (`ASSET_METADATA_VERSION`), and
 * once for those Firebase had read. A background job; it finds nothing unless the version was raised or
 * assets were imported. One file at a time, over all instances; a run cut off goes on at the next one. Only the metadata
 * changes: a caption in the file does not come back into an alt text someone removed.
 */
@Injectable()
export class AssetMetadataRefreshService implements OnModuleInit {
  private readonly logger = new Logger(AssetMetadataRefreshService.name);

  constructor(
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly assetMetadataRepository: AssetMetadataRepository,
    private readonly assetMetadataService: AssetMetadataService,
    private readonly backgroundJobService: BackgroundJobService,
  ) {}

  onModuleInit(): void {
    this.backgroundJobService.register({ name: 'asset-metadata-refresh', run: signal => this.refresh(signal) });
  }

  /** One run over every outdated image and video. The file being read when `signal` aborts is finished first. */
  async refresh(signal: AbortSignal): Promise<void> {
    const counts = { updated: 0, unchanged: 0, kept: 0, givenUp: 0, failed: 0 };
    let failures = 0;
    /** Tried in this run: with one more try they come up again behind the cursor. */
    const failed = new Set<string>();
    /** The space whose assets changed since its last event: told once the run leaves it. */
    let changed: string | undefined;
    let cursor: AssetCursor | undefined;
    const tell = async () => {
      if (changed) await this.assetMetadataRepository.refreshed(changed);
      changed = undefined;
    };
    try {
      while (!signal.aborted && failures < MAX_FAILURES_IN_A_ROW) {
        const asset = await this.assetMetadataRepository.next(ASSET_METADATA_VERSION, cursor, async it => {
          if (failed.has(it.id)) return undefined;
          const reading = await this.read(it);
          failures = reading.failed ? failures + 1 : 0;
          if (reading.failed === 'later') {
            failed.add(it.id);
            counts.failed++;
            return undefined;
          }
          const { metadata } = reading;
          if (reading.failed) counts.givenUp++;
          else if (!metadata) counts.kept++;
          else if (isDeepStrictEqual(metadata, it.metadata)) counts.unchanged++;
          else {
            if (changed !== it.spaceId) await tell();
            changed = it.spaceId;
            counts.updated++;
          }
          return metadata ?? it.metadata;
        });
        if (!asset) break;
        cursor = { metadataTries: asset.metadataTries, spaceId: asset.spaceId, id: asset.id };
      }
    } finally {
      await tell();
    }
    if (Object.values(counts).every(it => it === 0)) return;
    this.logger.log(
      `Asset metadata read again (version ${ASSET_METADATA_VERSION}): ${counts.updated} updated, ${counts.unchanged} unchanged, ` +
        `${counts.kept} kept (file missing or damaged), ${counts.givenUp} given up, ${counts.failed} to try again`,
    );
  }

  /** Reads the asset's file. A try is counted before the file is, but not while the storage does not even answer. */
  private async read(asset: AssetEntity): Promise<Reading> {
    const key = asset.originalName && originalKey(asset.spaceId, asset.id, asset.originalName);
    let stored;
    try {
      stored = key && (await this.storage.stat(key));
    } catch (error) {
      this.logger.warn(`The storage did not answer for ${label(asset)}, tried again later: ${errorMessage(error)}`);
      return { failed: 'later' };
    }
    if (!key || !stored) {
      this.logger.warn(`${label(asset)} has no stored file: its metadata stays as it is`);
      return {};
    }
    // Already so many: the server went down during the last one.
    if (asset.metadataTries < MAX_TRIES) {
      await this.assetMetadataRepository.addTry(asset);
      const { metadata, version } = await this.assetMetadataService.extract(key, asset.type ?? '', asset.alt);
      if (version !== undefined) {
        if (metadata && isRead(metadata)) return { metadata };
        this.logger.warn(`${label(asset)} is damaged: its metadata stays as it is`);
        return {};
      }
      if (asset.metadataTries + 1 < MAX_TRIES) {
        this.logger.warn(`Could not read ${label(asset)}, tried again later`);
        return { failed: 'later' };
      }
    }
    this.logger.warn(`Could not read ${label(asset)} in ${MAX_TRIES} tries: its metadata stays as it is`);
    return { failed: 'forGood' };
  }
}

/** The asset in a log line: its ids and stored name. */
const label = (asset: AssetEntity): string => `${asset.originalName ?? 'asset'} (space ${asset.spaceId}, asset ${asset.id})`;
