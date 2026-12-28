import { CONTENT_WRITERS, type PreviewToken } from '@localess/shared';
import { Controller, HttpCode, Param, Post } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import { SpaceTokenService } from '../services/space-token.service.js';

/**
 * The value of the space's system token, with which the app opens Links, Draft JSON and Published JSON on the CDN API. For
 * everyone who writes contents, who may not see the token list. A POST: a space without the token gets it.
 */
@Controller('api/app/spaces/:spaceId/preview-token')
@RequireRole(CONTENT_WRITERS)
export class SpacePreviewTokenController {
  constructor(private readonly spaceTokenService: SpaceTokenService) {}

  @Post()
  @HttpCode(200)
  find(@Param('spaceId', UuidParamPipe) spaceId: string): Promise<PreviewToken> {
    return this.spaceTokenService.findPreviewToken(spaceId);
  }
}
