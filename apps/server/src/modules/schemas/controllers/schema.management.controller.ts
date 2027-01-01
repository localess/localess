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
import { pushRefusedMessage } from '../utils/schema-conflicts.js';

const NO_STORE = 'no-store';

/** An older CLI does not know `deprecated`: its pull leaves it out of the code, and its push takes it off in the space, unsaid. */
const MINIMUM_CLI_VERSION = '5.4.0';

/**
 * Schemas on the Management API (`Authorization: Bearer` with a management token), for the CLI: the OpenAPI document,
 * the schema export, what still uses what is deprecated, the schema push (create, update, and delete what it leaves
 * out and nothing uses), what a push takes off the website and what still uses the schemas it leaves out.
 */
@ManagementToken({ minimumCliVersion: MINIMUM_CLI_VERSION })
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
   * The schemas of the space that a push of these leaves out, and what uses each once it is applied (`SchemaLeftOut[]`),
   * for the CLI to say what it keeps and what it can delete. Reads only, as `schemas/losses`.
   */
  @Post('schemas/left-out')
  @HttpCode(200)
  async findLeftOut(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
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
    void reply.send(await this.schemaService.findLeftOut(spaceId, body.data.schemas, plan));
  }

  /**
   * Creates and updates schemas; all or nothing. Schemas left out are kept, but for those of `deleteUnused` that nothing
   * uses once the push is written. Refused when documents lose content by it
   * that `acceptedLosses` does not name, the losses beside the reasons.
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
    const { acceptedLosses = [], deleteUnused } = body.data;
    const { errors, losses, deleted, kept } = plan.errors.length
      ? { errors: plan.errors, losses: [], deleted: [], kept: [] }
      : await this.schemaService.applyPush(spaceId, plan, acceptedLosses, deleteUnused ?? []);
    if (losses.length > 0) {
      sendV1Error(reply, 400, 'failed-precondition', pushRefusedMessage(losses), { details: { errors, losses } });
      return;
    }
    if (errors.length > 0) {
      sendV1Error(reply, 400, 'failed-precondition', 'Referential integrity check failed', { details: { errors } });
      return;
    }
    const ids = { created: plan.creates.map(it => it.id), updated: plan.updates.map(it => it.id), deleted };
    const counts = { created: ids.created.length, updated: ids.updated.length, unchanged: plan.unchanged.length, deleted: deleted.length };
    const alsoDeleted = deleteUnused ? `, deleted ${counts.deleted}` : '';
    const answer: SchemaPushResponse = {
      message: `Created ${counts.created}, updated ${counts.updated}${alsoDeleted} schemas (${counts.unchanged} unchanged)`,
      counts,
      ids,
      kept,
    };
    void reply.send(answer);
  }
}
