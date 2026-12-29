import type { SpaceRole } from '@localess/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { spaceMembers } from '../../infra/database/schema.js';
import type { SpaceMemberEntity } from '../../shared/entities/space-member.entity.js';

/** The roles users have in single spaces, as every request checks them. Reads only: the Spaces and Users modules write them. */
@Injectable()
export class SpaceMemberLookupRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The user's role in the space (both UUIDs); `undefined`: not a member. */
  async findRole(spaceId: string, userId: string): Promise<SpaceRole | undefined> {
    const member = await this.db.query.spaceMembers.findFirst({
      columns: { role: true },
      where: and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)),
    });
    return member?.role;
  }

  /** Every space the user is a member of, with their role there. */
  findAll(userId: string): Promise<Pick<SpaceMemberEntity, 'spaceId' | 'role'>[]> {
    return this.db.query.spaceMembers.findMany({ columns: { spaceId: true, role: true }, where: eq(spaceMembers.userId, userId) });
  }
}
