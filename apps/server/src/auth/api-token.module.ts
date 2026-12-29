import { Module } from '@nestjs/common';

import { CdnTokenGuard } from './guards/cdn-token.guard.js';
import { ManagementTokenGuard } from './guards/management-token.guard.js';
import { ApiTokenRepository } from './repositories/api-token.repository.js';
import { TemporaryTokenRepository } from './repositories/temporary-token.repository.js';
import { TemporaryTokenService } from './services/temporary-token.service.js';
import { TokenAuthService } from './services/token-auth.service.js';
import { SpaceAccessModule } from './space-access.module.js';

/**
 * Space API tokens as the CDN and Management APIs check them; imported by every feature with such a controller (the guards
 * attached by `@CdnToken` / `@ManagementToken` are resolved in the controller's module). With the temporary tokens of the app's
 * own links, which the CDN API reads and the spaces module hands out.
 */
@Module({
  imports: [SpaceAccessModule],
  providers: [TokenAuthService, TemporaryTokenService, ApiTokenRepository, TemporaryTokenRepository, CdnTokenGuard, ManagementTokenGuard],
  exports: [TokenAuthService, TemporaryTokenService, CdnTokenGuard, ManagementTokenGuard],
})
export class ApiTokenModule {}
