import { Module } from '@nestjs/common';

import { TaskController } from './controllers/task.controller.js';
import { TaskLogController } from './controllers/task-log.controller.js';
import { AssetTransferRepository } from './repositories/asset-transfer.repository.js';
import { TaskRepository } from './repositories/task.repository.js';
import { TaskLogRepository } from './repositories/task-log.repository.js';
import { TranslationTransferRepository } from './repositories/translation-transfer.repository.js';
import { AssetTransferService } from './services/asset-transfer.service.js';
import { TaskService } from './services/task.service.js';
import { TaskLogService } from './services/task-log.service.js';
import { TaskProgressService } from './services/task-progress.service.js';
import { TranslationTransferService } from './services/translation-transfer.service.js';
import { TranslationTranslateService } from './services/translation-translate.service.js';
import { TaskRunner } from './workers/task-runner.service.js';
import { TaskWorker } from './workers/task-worker.service.js';

/**
 * Background jobs (was the `task-oncreate` Cloud Function). Layered (docs/server/architecture.md): its
 * own controllers, services, repositories and workers; no other feature module. The jobs read and write the
 * assets and translations tables with their own queries, under the shared data rules.
 */
@Module({
  controllers: [TaskController, TaskLogController],
  providers: [
    TaskService,
    TaskLogService,
    TaskProgressService,
    AssetTransferService,
    TranslationTransferService,
    TranslationTranslateService,
    TaskRunner,
    TaskWorker,
    TaskRepository,
    TaskLogRepository,
    AssetTransferRepository,
    TranslationTransferRepository,
  ],
  exports: [TaskWorker],
})
export class TaskModule {}
