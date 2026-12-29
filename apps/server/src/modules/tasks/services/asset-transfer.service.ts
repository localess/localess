import { Inject, Injectable } from '@nestjs/common';

import { STORAGE_DRIVER, type StorageDriver } from '../../../infra/storage/storage.driver.js';
import type { TaskEntity } from '../../../shared/entities/task.entity.js';
import { AssetMetadataService } from '../../../shared/services/asset-metadata.service.js';
import { assetOriginalKey } from '../../../shared/utils/asset-files.js';
import { AssetTransferRepository } from '../repositories/asset-transfer.repository.js';
import { formatCount, MAX_PROBLEM_LINES, type TaskOutcome } from '../utils/task.utils.js';
import type { TaskProgressReporter } from '../utils/task-progress.js';
import { TaskLogService } from './task-log.service.js';

/**
 * Whether the file was really read. A damaged one is no error: it comes back as some other format, without dimensions or
 * duration, and must not replace what is known. An SVG may have no size of its own.
 */
function isRead(metadata: Record<string, unknown>): boolean {
  return metadata['format'] === 'svg' || metadata['width'] !== undefined || metadata['duration'] !== undefined;
}

/** ASSET_REGEN_METADATA: reads the metadata of every image and video again (assets move with the full export, not as tasks of their own). */
@Injectable()
export class AssetTransferService {
  constructor(
    private readonly assetTransferRepository: AssetTransferRepository,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly assetMetadataService: AssetMetadataService,
    private readonly taskLogService: TaskLogService,
  ) {}

  /**
   * Images and videos only: other files have no metadata. One whose file is missing or can't be read keeps what it has
   * and is named in the logs (the first 100), without failing the task.
   */
  async regenerateMetadata(task: TaskEntity, progress: TaskProgressReporter): Promise<TaskOutcome> {
    const files = await this.assetTransferRepository.findMediaFiles(task.spaceId);
    await this.taskLogService.log(task, 'info', `found ${files.length} images and videos`);
    let updated = 0;
    const missing: string[] = [];
    const unreadable: string[] = [];
    for (const [index, file] of files.entries()) {
      await progress.report('Regenerating', index, files.length);
      const label = `${file.name}${file.extension ?? ''} (${file.id})`;
      const key = file.originalName && assetOriginalKey(task.spaceId, file.id, file.originalName);
      if (!key || !(await this.storage.stat(key))) {
        missing.push(`${label} has no file`);
        continue;
      }
      const { metadata, alt } = await this.assetMetadataService.extract(key, file.type ?? '', file.alt);
      if (!metadata || !isRead(metadata)) {
        unreadable.push(`${label} could not be read`);
        continue;
      }
      await this.assetTransferRepository.updateMetadata(task.spaceId, file.id, { metadata, alt });
      updated++;
    }
    await progress.report('Regenerating', files.length, files.length);
    await progress.flush();
    await this.assetTransferRepository.metadataRefreshed(task.spaceId);
    await this.taskLogService.logMany(
      task,
      [...unreadable, ...missing].slice(0, MAX_PROBLEM_LINES).map(message => ({ level: 'warn' as const, message })),
    );
    await this.taskLogService.log(
      task,
      'info',
      `${formatCount(updated)} updated · ${formatCount(unreadable.length)} could not be read · ${formatCount(missing.length)} without a file`,
    );
    return { status: 'finished' };
  }
}
