import { type Page, SPACE_ADMINS, type WebhookLog, type WebhookLogPageable } from '@localess/shared';
import { zWebhookLogPageable } from '@localess/shared/zod';
import { Controller, Get, Param, Post, Query } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import { WebhookLogService } from '../services/webhook-log.service.js';

/** A webhook's delivery logs. */
@Controller('api/app/spaces/:spaceId/webhooks/:webhookId/logs')
@RequireRole(SPACE_ADMINS)
export class WebhookLogController {
  constructor(private readonly webhookLogService: WebhookLogService) {}

  /** One page for the webhook's page: `?page=&size=&sort=&direction=` (Pageable, newest first), `?event=`, `?status=`, `?search=` (the log id). */
  @Get()
  findAll(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('webhookId', UuidParamPipe) webhookId: string,
    @Query({ schema: zWebhookLogPageable }) query: WebhookLogPageable,
  ): Promise<Page<WebhookLog>> {
    return this.webhookLogService.findAll(spaceId, webhookId, query);
  }

  /** Sends the log's event again, to the webhook as it is now, and waits for the answer: the new log. */
  @Post(':logId/resend')
  resend(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('webhookId', UuidParamPipe) webhookId: string,
    @Param('logId', UuidParamPipe) logId: string,
  ): Promise<WebhookLog> {
    return this.webhookLogService.resend(spaceId, webhookId, logId);
  }
}
