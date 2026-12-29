import { Module } from '@nestjs/common';

import { SpaceMemberLookupRepository } from './repositories/space-member-lookup.repository.js';
import { SpaceAccessService } from './services/space-access.service.js';

/** A user's role in a space, for whoever checks one: the App API (`AuthModule`) and the temporary tokens (`ApiTokenModule`). */
@Module({
  providers: [SpaceAccessService, SpaceMemberLookupRepository],
  exports: [SpaceAccessService],
})
export class SpaceAccessModule {}
