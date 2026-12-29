import type { SpaceMemberPageable, SpaceRole } from '@localess/shared';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, exists, ilike, isNotNull, or, type SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { spaceMembers, users } from '../../../infra/database/schema.js';
import { type Transaction, transaction } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { publishSpaceMember } from '../../../shared/data-rules/space-members.js';
import type { UserSelect } from '../../../shared/entities/user.entity.js';
import { containsPattern, offsetOf } from '../../../shared/utils/paging.js';

export const NO_SUCH_USER = 'No user has this email';

/**
 * Users' roles in one space (`space_members`), read as the users who have access. Every change publishes the two events of
 * `publishSpaceMember` in its transaction. Admin → Users writes the same rows, a user's whole list (`UserRepository`).
 */
@Injectable()
export class SpaceMemberRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /** One page of the users with a global role or one in this space, each with only their row in this space. */
  findAll(spaceId: string, query: SpaceMemberPageable): Promise<UserSelect[]> {
    const order = query.direction === 'desc' ? desc : asc;
    const column = { email: users.email, name: users.displayName }[query.sort];
    return this.db.query.users.findMany({
      where: this.where(spaceId, query),
      orderBy: [order(column), asc(users.id)],
      limit: query.size,
      offset: offsetOf(query),
      with: { spaceMembers: { where: eq(spaceMembers.spaceId, spaceId) } },
    });
  }

  /** How many users have access and match the query's search. */
  findAllCount(spaceId: string, query: SpaceMemberPageable): Promise<number> {
    return this.db.$count(users, this.where(spaceId, query));
  }

  /** The user with their row in this space; `undefined` when they have none (whatever their global role). */
  findOne(spaceId: string, userId: string): Promise<UserSelect | undefined> {
    return this.db.query.users.findFirst({
      where: and(eq(users.id, userId), this.isMember(spaceId)),
      with: { spaceMembers: { where: eq(spaceMembers.spaceId, spaceId) } },
    });
  }

  /** The user with exactly this email (case-insensitive). */
  async findUserIdByEmail(email: string): Promise<string | undefined> {
    const user = await this.db.query.users.findFirst({
      columns: { id: true },
      where: eq(sql`lower(${users.email})`, email.toLowerCase()),
    });
    return user?.id;
  }

  /**
   * `false`: the user has a role in the space already, which stays as it is. Locked against being deleted meanwhile; one who
   * just was is a `NotFoundException`.
   */
  create(spaceId: string, userId: string, role: SpaceRole, tx?: Transaction): Promise<boolean> {
    return transaction(this.db, tx, async t => {
      const found = await t.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('key share');
      if (!found.length) throw new NotFoundException(NO_SUCH_USER);
      const created = await t.insert(spaceMembers).values({ spaceId, userId, role }).onConflictDoNothing().returning();
      if (created.length) await publishSpaceMember(this.eventService, { spaceId, userId }, 'created', t);
      return created.length > 0;
    });
  }

  /** The event only when the row is still there. */
  update(spaceId: string, userId: string, role: SpaceRole, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      const updated = await t.update(spaceMembers).set({ role }).where(this.byId(spaceId, userId)).returning();
      if (updated.length) await publishSpaceMember(this.eventService, { spaceId, userId }, 'updated', t);
    });
  }

  /** The event only when a row went (removed meanwhile: nothing to announce). */
  delete(spaceId: string, userId: string, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      const deleted = await t.delete(spaceMembers).where(this.byId(spaceId, userId)).returning();
      if (deleted.length) await publishSpaceMember(this.eventService, { spaceId, userId }, 'deleted', t);
    });
  }

  private where(spaceId: string, query: SpaceMemberPageable): SQL | undefined {
    const conditions: (SQL | undefined)[] = [or(isNotNull(users.role), this.isMember(spaceId))];
    if (query.search) {
      const pattern = containsPattern(query.search);
      conditions.push(or(ilike(users.email, pattern), ilike(users.displayName, pattern)));
    }
    return and(...conditions);
  }

  /** The user has a row in the space. */
  private isMember(spaceId: string): SQL {
    return exists(
      this.db
        .select({ userId: spaceMembers.userId })
        .from(spaceMembers)
        .where(and(eq(spaceMembers.userId, users.id), eq(spaceMembers.spaceId, spaceId))),
    );
  }

  private byId(spaceId: string, userId: string): SQL | undefined {
    return and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId));
  }
}
