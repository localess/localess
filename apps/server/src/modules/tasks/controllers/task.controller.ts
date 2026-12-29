import type { MultipartFile } from '@fastify/multipart';
import type { Page, Task, TaskActiveQuery, TaskCreate, TaskPageable, UserRole } from '@localess/shared';
import { ANY_ROLE, CONTENT_WRITERS } from '@localess/shared';
import { zTaskActiveQuery, zTaskCreate, zTaskImportCreate, zTaskPageable } from '@localess/shared/zod';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { RequireRole } from '../../../auth/decorators.js';
import { CurrentRole, CurrentUser } from '../../../auth/request-context.js';
import { buildContentDisposition } from '../../../infra/http/content-disposition.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { TaskService } from '../services/task.service.js';
import { assertCanManage } from '../utils/task-roles.js';

/** Values of the non-file parts that preceded the file in the multipart body. */
function fieldValues(file: MultipartFile): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, field] of Object.entries(file.fields)) {
    const part = Array.isArray(field) ? field[0] : field;
    if (part && part.type === 'field') values[key] = String(part.value);
  }
  return values;
}

/** Export/import tasks of a space; the task worker runs them (TaskService, workers/). */
@Controller('api/app/spaces/:spaceId/tasks')
export class TaskController {
  constructor(private readonly taskService: TaskService) {}

  @Get()
  @RequireRole(CONTENT_WRITERS)
  findAll(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Query({ schema: zTaskPageable }) query: TaskPageable,
    @CurrentRole() role: UserRole,
  ): Promise<Page<Task>> {
    return this.taskService.findAll(spaceId, query, role);
  }

  /** Queued and running tasks, every kind for every role: what a screen warns about while they change its data. */
  @Get('active')
  @RequireRole(ANY_ROLE)
  findActive(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Query({ schema: zTaskActiveQuery }) query: TaskActiveQuery,
  ): Promise<Task[]> {
    return this.taskService.findActive(spaceId, query);
  }

  @Get(':id')
  @RequireRole(CONTENT_WRITERS)
  findOne(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('id', UuidParamPipe) id: string,
    @CurrentRole() role: UserRole,
  ): Promise<Task> {
    return this.taskService.findOne(spaceId, id, role);
  }

  /** The task's file (export result or uploaded import), as an attachment. */
  @Get(':id/download')
  @RequireRole(CONTENT_WRITERS)
  async download(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('id', UuidParamPipe) id: string,
    @CurrentRole() role: UserRole,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { filename, size, stream } = await this.taskService.download(spaceId, id, role);
    void reply
      .header('content-disposition', buildContentDisposition(filename, true))
      .header('content-length', size)
      .header('cache-control', 'private, no-store')
      .type(filename.endsWith('.json') ? 'application/json' : 'application/zip')
      .send(stream);
  }

  /** Exports and metadata regeneration: `{ kind, path? | locale? }`. */
  @Post()
  @RequireRole(CONTENT_WRITERS)
  create(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Body({ schema: zTaskCreate }) body: TaskCreate,
    @CurrentRole() role: UserRole,
    @CurrentUser() user: UserEntity,
  ): Promise<Task> {
    return this.taskService.create(spaceId, body, role, user);
  }

  /**
   * Imports: `multipart/form-data` with `kind` (and `locale` for a single-locale translation import)
   * **before** the `file` part. The file is stored as the task's original.
   */
  @Post('import')
  @RequireRole(CONTENT_WRITERS)
  async createImport(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Req() request: FastifyRequest,
    @CurrentRole() role: UserRole,
    @CurrentUser() user: UserEntity,
  ): Promise<Task> {
    if (!request.isMultipart()) throw new BadRequestException('Expected multipart/form-data');
    const file = await request.file();
    if (!file) throw new BadRequestException('Missing file part');
    const fields = zTaskImportCreate.safeParse(fieldValues(file));
    if (!fields.success) {
      file.file.resume();
      throw new BadRequestException(fields.error.issues.map(it => `${it.path.join('.')}: ${it.message}`).join('; '));
    }
    try {
      assertCanManage(role, fields.data.kind);
    } catch (error) {
      file.file.resume();
      throw error;
    }
    return this.taskService.createImport(spaceId, { ...fields.data, filename: file.filename, stream: file.file }, role, user);
  }

  /** Logs cascade; the task's files go too. */
  @Delete(':id')
  @HttpCode(204)
  @RequireRole(CONTENT_WRITERS)
  remove(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('id', UuidParamPipe) id: string,
    @CurrentRole() role: UserRole,
  ): Promise<void> {
    return this.taskService.remove(spaceId, id, role);
  }
}
