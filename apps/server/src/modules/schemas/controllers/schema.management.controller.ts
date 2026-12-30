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
 * the schema export, what still uses what is deprecated, the schema push (create and update) and what a push takes off
 * the website.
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

  /** What still uses the deprecated schemas, fields and values (`SchemaDeprecation[]`), for the CLI's `schema diff`. */
  @Get('schemas/deprecated')
  async findDeprecations(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const deprecations = await this.schemaService.exportDeprecations((request.params as Params)['spaceId']);
    if (!deprecations) {
      sendV1Error(reply, 404, 'not-found', 'Not found', { cacheControl: NO_STORE });
      return;
    }
    void reply.send(deprecations);
  }

  /**
   * What the website loses once these schemas are pushed (`SchemaPushLosses[]`), for the CLI to say before it pushes.
   * Reads only: a POST for its body, the push's. What the push would refuse is left to the push.
   */
  @Post('schemas/losses')
  @HttpCode(200)
  async findLosses(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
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
    void reply.send(await this.schemaService.findPushLosses(spaceId, plan));
  }

  /**
   * Creates and updates schemas (schemas left out are kept); all or nothing. Refused when documents lose content by it
   * that `acceptedLosses` does not name, the losses beside the reasons: a CLI older than 5.4.0 shows the reasons.
   */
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
    const { errors, losses } = plan.errors.length
      ? { errors: plan.errors, losses: [] }
      : await this.schemaService.applyPush(spaceId, plan, body.data.acceptedLosses ?? []);
    if (losses.length > 0) {
      const message = 'The push takes content off the website: deprecate what goes instead, or accept it with @localess/cli 5.4.0 or later';
      sendV1Error(reply, 400, 'failed-precondition', message, { details: { errors, losses } });
      return;
    }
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
