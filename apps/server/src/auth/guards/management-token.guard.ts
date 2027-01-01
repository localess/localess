import { TokenType } from '@localess/shared';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { isUuid } from '../../infra/database/id.js';
import { assertCliVersion } from '../../infra/http/v1/cli-version.js';
import { V1Error } from '../../infra/http/v1/v1-error.js';
import { assertValidIdParams, type Params } from '../../infra/http/v1/v1-request.js';
import { importUnavailableMessage } from '../../shared/http/space-id.js';
import { parseApiToken } from '../../shared/utils/api-token-format.js';
import { MINIMUM_CLI_VERSION } from '../decorators.js';
import { TokenAuthService } from '../services/token-auth.service.js';

const NO_STORE = 'no-store';
/** RFC 7235: the scheme is case-insensitive; exactly one value after it. */
const BEARER = /^Bearer (\S+)$/i;

/**
 * `Authorization: Bearer mgt_…` on the Management API, checked against the database on every request (no cache: a revoked
 * token stops at once). Any failure is the same 401 with `WWW-Authenticate: Bearer`; only then a space being imported
 * answers 503, and a `@localess/cli` too old for the controller 426. Every response is `no-store`.
 */
@Injectable()
export class ManagementTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokenAuthService: TokenAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    void http.getResponse<FastifyReply>().header('cache-control', NO_STORE);
    const params = request.params as Params;
    assertValidIdParams(params, NO_STORE);
    const value = BEARER.exec(request.headers.authorization ?? '')?.[1];
    const unauthenticated = new V1Error(401, 'unauthenticated', 'Missing or invalid API token', {
      cacheControl: NO_STORE,
      headers: { 'www-authenticate': 'Bearer' },
    });
    // A well-formed id that is not a UUID names no space (spaces are UUIDs; old Firestore ids only reach the CDN's assets).
    if (parseApiToken(value) !== TokenType.MANAGEMENT || !isUuid(params['spaceId'])) throw unauthenticated;
    const token = await this.tokenAuthService.find(params['spaceId'], value as string);
    if (!token || token.type !== TokenType.MANAGEMENT) throw unauthenticated;
    const minimumCliVersion = this.reflector.get<string | undefined>(MINIMUM_CLI_VERSION, context.getClass());
    if (minimumCliVersion) assertCliVersion(request, minimumCliVersion, NO_STORE);
    // Only now, for a caller holding the space's token: a space whose import runs or failed is half there.
    const importStatus = await this.tokenAuthService.findImportStatus(params['spaceId']);
    if (importStatus) {
      throw new V1Error(503, 'unavailable', importUnavailableMessage(importStatus), {
        cacheControl: NO_STORE,
        headers: { 'retry-after': '60' },
      });
    }
    request.apiToken = token;
    return true;
  }
}
