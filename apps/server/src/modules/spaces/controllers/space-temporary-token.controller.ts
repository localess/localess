import { CONTENT_WRITERS, type TemporaryToken } from '@localess/shared';
import { Controller, Param, Post } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { CurrentUser } from '../../../auth/request-context.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { SpaceTokenService } from '../services/space-token.service.js';

/**
 * A token for one link the app opens on the CDN API (Links, Draft JSON, Published JSON), valid for an hour. For everyone who
 * writes contents, who may not see the token list.
 */
@Controller('api/app/spaces/:spaceId/temporary-tokens')
@RequireRole(CONTENT_WRITERS)
export class SpaceTemporaryTokenController {
  constructor(private readonly spaceTokenService: SpaceTokenService) {}

  @Post()
  create(@Param('spaceId', UuidParamPipe) spaceId: string, @CurrentUser() user: UserEntity): Promise<TemporaryToken> {
    return this.spaceTokenService.createTemporary(spaceId, user.id);
  }
}
