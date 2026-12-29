import { Inject, Injectable, OnModuleInit } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../../infra/config/config.js';
import { BackgroundJobService } from '../../../shared/services/background-job.service.js';
import { WebhookLogRepository } from '../repositories/webhook-log.repository.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Deletes webhook delivery logs older than `LOCALESS_WEBHOOK_LOG_DAYS` (30 by default): one row is written per
 * delivery, so without this they grow forever. A background job, once a day: the setting counts days.
 */
@Injectable()
export class WebhookLogCleanupService implements OnModuleInit {
  constructor(
    private readonly webhookLogRepository: WebhookLogRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly backgroundJobService: BackgroundJobService,
  ) {}

  onModuleInit(): void {
    this.backgroundJobService.register({ name: 'webhook-log-cleanup', everyMs: DAY, run: () => this.cleanup() });
  }

  async cleanup(): Promise<void> {
    await this.webhookLogRepository.deleteBefore(new Date(Date.now() - this.config.webhookLogDays * DAY));
  }
}
