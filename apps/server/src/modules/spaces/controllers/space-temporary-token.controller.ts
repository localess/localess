import { CONTENT_WRITERS, type TemporaryToken } from '@localess/shared';
import { Controller, Param, Post } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { CurrentUser } from '../../../auth/request-context.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { SpaceTokenService } from '../services/space-token.service.js';

/**
 * The caller's token for the links the app opens on the CDN API (Links, Draft JSON, Published JSON): the same one until 15
 * minutes before its hour is over, then a new one. For everyone who writes contents, who may not see the token list.
 */
@Controller('api/app/spaces/:spaceId/temporary-tokens')
@RequireRole(CONTENT_WRITERS)
export class SpaceTemporaryTokenController {
  constructor(private readonly spaceTokenService: SpaceTokenService) {}

  @Post()
  findOrCreate(@Param('spaceId', UuidParamPipe) spaceId: string, @CurrentUser() user: UserEntity): Promise<TemporaryToken> {
    return this.spaceTokenService.findOrCreateTemporary(spaceId, user.id);
  }
}
