import type { SchemaPushResponse } from '@localess/shared';
import { zSchemaPush } from '@localess/shared/zod';
import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ManagementToken } from '../../../auth/token-auth.decorators.js';
import { MANAGEMENT_SPACE_ROUTE } from '../../../infra/http/v1/api-paths.js';
import { Params } from '../../../infra/http/v1/v1-request.js';
import { bodyIssues, sendV1Error } from '../../../infra/http/v1/v1-response.js';
import { OpenApiService } from '../services/open-api.service.js';
import { SchemaService } from '../services/schema.service.js';

const NO_STORE = 'no-store';

/**
 * Schemas on the Management API (`Authorization: Bearer` with a management token), for the CLI: the OpenAPI document,
 * the schema export and the schema push (create and update).
 */
@ManagementToken()
@Controller(MANAGEMENT_SPACE_ROUTE)
export class SchemaManagementController {
  constructor(
    private readonly schemaService: SchemaService,
    private readonly openApiService: OpenApiService,
  ) {}

  @Get('open-api')
  async openApi(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const spaceId = (request.params as Params)['spaceId'];
    const document = await this.openApiService.find(spaceId);
    if (!document) {
      sendV1Error(reply, 404, 'not-found', 'Not found', { cacheControl: NO_STORE });
      return;
    }
    void reply.send(document);
  }

  @Get('schemas')
  async schemaExport(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const spaceId = (request.params as Params)['spaceId'];
    const exported = await this.schemaService.export(spaceId);
    if (!exported) {
      sendV1Error(reply, 404, 'not-found', 'Not found', { cacheControl: NO_STORE });
      return;
    }
    void reply.send(exported);
  }

  /** Creates and updates schemas (schemas left out are kept); all or nothing. */
  @Post('schemas')
  @HttpCode(200)
  async pushSchemas(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { spaceId } = request.params as Params;
    const body = zSchemaPush.safeParse(request.body);
    if (!body.success) {
      sendV1Error(reply, 400, 'invalid-argument', 'Bad request body', { details: bodyIssues(body.error) });
      return;
    }
    const plan = await this.schemaService.planPush(spaceId, body.data.schemas);
    if (!plan) {
      sendV1Error(reply, 404, 'not-found', 'Not found');
      return;
    }
    const errors = plan.errors.length > 0 ? plan.errors : await this.schemaService.applyPush(spaceId, plan);
    if (errors.length > 0) {
      sendV1Error(reply, 400, 'failed-precondition', 'Referential integrity check failed', { details: { errors } });
      return;
    }
    const ids = { created: plan.creates.map(it => it.id), updated: plan.updates.map(it => it.id) };
    const counts = { created: ids.created.length, updated: ids.updated.length, unchanged: plan.unchanged.length };
    const answer: SchemaPushResponse = {
      message: `Created ${counts.created}, updated ${counts.updated} schemas (${counts.unchanged} unchanged)`,
      counts,
      ids,
    };
    void reply.send(answer);
  }
}
