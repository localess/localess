import { CONTENT_WRITERS, type TaskLog, type UserRole } from '@localess/shared';
import { Controller, Get, Param } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { CurrentRole } from '../../../auth/request-context.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import { TaskLogService } from '../services/task-log.service.js';

/** The steps of a task, for its detail page. */
@Controller('api/app/spaces/:spaceId/tasks/:id/logs')
export class TaskLogController {
  constructor(private readonly taskLogService: TaskLogService) {}

  @Get()
  @RequireRole(CONTENT_WRITERS)
  findAll(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('id', UuidParamPipe) id: string,
    @CurrentRole() role: UserRole,
  ): Promise<TaskLog[]> {
    return this.taskLogService.findAll(spaceId, id, role);
  }
}
