import type { Page, WebhookLog, WebhookLogPageable } from '@localess/shared';
import { Injectable, NotFoundException } from '@nestjs/common';

import type { WebhookLogEntity } from '../../../shared/entities/webhook-log.entity.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { WebhookDispatcher } from '../../../shared/services/webhook-dispatcher.service.js';
import { toWebhookLog } from '../../../shared/transformers/webhook.transformer.js';
import { toPage } from '../../../shared/utils/paging.js';
import { WebhookRepository } from '../repositories/webhook.repository.js';
import { WebhookLogRepository } from '../repositories/webhook-log.repository.js';

/** A webhook's delivery logs. */
@Injectable()
export class WebhookLogService {
  constructor(
    private readonly spaceLookupRepository: SpaceLookupRepository,
    private readonly webhookRepository: WebhookRepository,
    private readonly webhookLogRepository: WebhookLogRepository,
    private readonly webhookDispatcher: WebhookDispatcher,
  ) {}

  /** One page, newest first: every delivery kept (`LOCALESS_WEBHOOK_LOG_DAYS`) can be reached. */
  async findAll(spaceId: string, webhookId: string, query: WebhookLogPageable): Promise<Page<WebhookLog>> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) throw new NotFoundException('Space not found');
    if (!(await this.webhookRepository.exists(spaceId, webhookId))) throw new NotFoundException('Webhook not found');
    const [rows, total] = await Promise.all([
      this.webhookLogRepository.findAll(webhookId, query),
      this.webhookLogRepository.findAllCount(webhookId, query),
    ]);
    return toPage(rows, total, query, toWebhookLog);
  }

  /** Sends the log's event to the webhook again and answers how it went: the new log, a failed one too. */
  async resend(spaceId: string, webhookId: string, logId: string): Promise<WebhookLog> {
    if (!(await this.spaceLookupRepository.exists(spaceId))) throw new NotFoundException('Space not found');
    const webhook = await this.webhookRepository.findOne(spaceId, webhookId);
    if (!webhook) throw new NotFoundException('Webhook not found');
    const log = await this.findLog(webhook.id, logId);
    const first = (await this.webhookLogRepository.findFirstSent(webhook.id, log.deliveryId)) ?? log;
    // A log is written once the answer is there.
    const occurredAt = new Date(first.createdAt.getTime() - first.duration);
    let sentId: string;
    try {
      sentId = await this.webhookDispatcher.resend(webhook, log, occurredAt);
    } catch (error) {
      // Deleted while its receiver was answering: the event went out, but there is no webhook left to log it for.
      if (!(await this.webhookRepository.findOne(spaceId, webhookId))) throw new NotFoundException('Webhook not found');
      throw error;
    }
    return toWebhookLog(await this.findLog(webhook.id, sentId));
  }

  private async findLog(webhookId: string, logId: string): Promise<WebhookLogEntity> {
    const log = await this.webhookLogRepository.findOne(webhookId, logId);
    if (!log) throw new NotFoundException('Webhook log not found');
    return log;
  }
}
