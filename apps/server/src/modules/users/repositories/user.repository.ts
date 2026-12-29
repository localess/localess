import type { SpaceRole, UserPageable } from '@localess/shared';
import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, ne, or, type SQL, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { newUuid } from '../../../infra/database/id.js';
import { sessions, spaceMembers, spaces, userCredentials, users } from '../../../infra/database/schema.js';
import { isUniqueViolation, type Transaction, transaction, USERS_EMAIL_INDEX } from '../../../infra/database/transaction.js';
import { EventService } from '../../../infra/events/event.service.js';
import { voidPasswordResetLinks } from '../../../shared/data-rules/password-reset-links.js';
import { publishDeletedUserMembers, publishSpaceMember } from '../../../shared/data-rules/space-members.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { USER_ACCESS, type UserWithAccess } from '../../../shared/queries/user.query.js';
import { containsPattern, offsetOf } from '../../../shared/utils/paging.js';

const SORT_COLUMNS = {
  email: users.email,
  name: users.displayName,
  role: users.role,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

/** A role in one space, as Admin → Users sets it. */
export interface SpaceMemberValues {
  spaceId: string;
  role: SpaceRole;
}

export type UserValues = Pick<UserEntity, 'email' | 'emailVerified' | 'displayName' | 'role'>;

export const EMAIL_TAKEN = 'A user with this email already exists';

/**
 * `work`, an email taken meanwhile a 409: the services check first (before hashing a password), but two requests for
 * one address can both pass that check; the unique index decides, and the loser's transaction rolls back whole.
 */
async function emailFree<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isUniqueViolation(error, USERS_EMAIL_INDEX)) throw new ConflictException(EMAIL_TAKEN);
    throw error;
  }
}
export type UserUpdate = Partial<Pick<UserEntity, 'email' | 'emailVerified' | 'displayName' | 'photoUrl' | 'role'>>;

/**
 * Users and their passwords (Admin → Users, the own profile). Every change of a user publishes a global `users`
 * event in its transaction; a password change does not (nothing the UI shows changes). At least one active admin
 * (role `admin`, not disabled) always remains: a change that would remove the last one is a `ConflictException`.
 */
@Injectable()
export class UserRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly eventService: EventService,
  ) {}

  /** One page by the query's sort (then the id, so ties page stably), each user with how they sign in and their space roles. */
  findAll(query: UserPageable): Promise<UserWithAccess[]> {
    const order = query.direction === 'desc' ? desc : asc;
    return this.db.query.users.findMany({
      where: this.where(query),
      orderBy: [order(SORT_COLUMNS[query.sort]), asc(users.id)],
      limit: query.size,
      offset: offsetOf(query),
      with: USER_ACCESS,
    });
  }

  /** How many users match the query's search and status. */
  findAllCount(query: UserPageable): Promise<number> {
    return this.db.$count(users, this.where(query));
  }

  /** The user with how they sign in and their space roles. */
  findOne(id: string): Promise<UserWithAccess | undefined> {
    return this.db.query.users.findFirst({ where: eq(users.id, id), with: USER_ACCESS });
  }

  /** Whether another user has this email (case-insensitive); `exceptId`: the user changing theirs. */
  async existsByEmail(email: string, exceptId?: string): Promise<boolean> {
    const sameEmail = sql`lower(${users.email}) = ${email.toLowerCase()}`;
    return (await this.db.$count(users, exceptId ? and(sameEmail, ne(users.id, exceptId)) : sameEmail)) > 0;
  }

  /**
   * A new user, with an argon2id password hash when given one (`changeRequired`: the user must replace it at first
   * sign-in), and their roles in single spaces (an unknown space: `BadRequestException`). Answers the new user's id.
   */
  async create(
    values: UserValues,
    password?: { hash: string; changeRequired: boolean },
    members: SpaceMemberValues[] = [],
    tx?: Transaction,
  ): Promise<string> {
    const id = newUuid();
    await emailFree(
      transaction(this.db, tx, async t => {
        await t.insert(users).values({ id, ...values });
        if (password) {
          await t
            .insert(userCredentials)
            .values({ userId: id, passwordHash: password.hash, hashAlgo: 'argon2id', passwordChangeRequired: password.changeRequired });
        }
        await this.replaceSpaceMembers(t, id, members);
        await this.changed(id, 'created', t);
      }),
    );
    return id;
  }

  /**
   * The user is checked by the service; taking the last active admin's role away is a `ConflictException`. A new email
   * voids the user's unused reset links: they went to the old address. `members` replaces the user's roles in single spaces
   * (left out: kept); an unknown space is a `BadRequestException`, and nothing changes.
   */
  update(id: string, values: UserUpdate, members?: SpaceMemberValues[], tx?: Transaction): Promise<void> {
    return emailFree(
      transaction(this.db, tx, async t => {
        if (values.role !== undefined && values.role !== 'admin') await this.keepAnActiveAdmin(t, id);
        await t.update(users).set(values).where(eq(users.id, id));
        if (values.email !== undefined) await voidPasswordResetLinks(t, id);
        if (members) await this.replaceSpaceMembers(t, id, members);
        await this.changed(id, 'updated', t);
      }),
    );
  }

  /** Sets `disabled`; disabling also deletes the user's sessions, so they are signed out at once, and their reset links. */
  updateStatus(id: string, disabled: boolean, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      if (disabled) await this.keepAnActiveAdmin(t, id);
      await t.update(users).set({ disabled }).where(eq(users.id, id));
      if (disabled) {
        await t.delete(sessions).where(eq(sessions.userId, id));
        await voidPasswordResetLinks(t, id);
      }
      await this.changed(id, 'updated', t);
    });
  }

  /**
   * Sets (or replaces) the user's argon2id password hash: one they chose, so no change is required any more. Their
   * unused reset links go.
   */
  updatePasswordHash(userId: string, passwordHash: string, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      await voidPasswordResetLinks(t, userId);
      await t
        .insert(userCredentials)
        .values({ userId, passwordHash, hashAlgo: 'argon2id' })
        .onConflictDoUpdate({
          target: userCredentials.userId,
          set: { passwordHash, hashAlgo: 'argon2id', passwordChangeRequired: false, updatedAt: new Date() },
        });
    });
  }

  /**
   * Credentials, sessions, reset tokens and space roles cascade. The events only when a row went (deleted meanwhile: nothing to
   * announce). The user is locked first, so no space role is added between reading them and the delete.
   */
  delete(id: string, tx?: Transaction): Promise<void> {
    return transaction(this.db, tx, async t => {
      await this.keepAnActiveAdmin(t, id);
      await t.select({ id: users.id }).from(users).where(eq(users.id, id)).for('update');
      const members = await t.select({ spaceId: spaceMembers.spaceId }).from(spaceMembers).where(eq(spaceMembers.userId, id));
      const deleted = await t.delete(users).where(eq(users.id, id)).returning({ id: users.id });
      if (!deleted.length) return;
      await this.changed(id, 'deleted', t);
      await publishDeletedUserMembers(
        this.eventService,
        id,
        members.map(it => it.spaceId),
        t,
      );
    });
  }

  private where(query: UserPageable): SQL | undefined {
    const conditions: SQL[] = [];
    if (query.search) {
      const pattern = containsPattern(query.search);
      conditions.push(or(ilike(users.email, pattern), ilike(users.displayName, pattern)) as SQL);
    }
    if (query.active) conditions.push(eq(users.disabled, query.active === 'inactive'));
    return and(...conditions);
  }

  /**
   * Refuses a change that takes user `id` out of the active admins when they are the last one: nobody could manage
   * users any more. The active admins' rows stay locked until the transaction ends (in id order, so two such changes
   * never deadlock), so two admins removing each other at once can't both pass.
   */
  private async keepAnActiveAdmin(tx: Transaction, id: string): Promise<void> {
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.disabled, false)))
      .orderBy(asc(users.id))
      .for('update');
    if (admins.length === 1 && admins[0].id === id) throw new ConflictException('At least one active admin must remain');
  }

  /**
   * Makes `members` the user's roles in single spaces: rows no longer named go, a new role is written, an unchanged row is
   * left as it is. The spaces are locked against deletion until the transaction ends (in id order), so none is unknown to
   * the foreign key once it was found here.
   */
  private async replaceSpaceMembers(tx: Transaction, userId: string, members: SpaceMemberValues[]): Promise<void> {
    const wanted = new Map(members.map(it => [it.spaceId.toLowerCase(), it.role]));
    if (wanted.size) {
      const found = await tx
        .select({ id: spaces.id })
        .from(spaces)
        .where(inArray(spaces.id, [...wanted.keys()]))
        .orderBy(asc(spaces.id))
        .for('key share');
      const known = new Set(found.map(it => it.id));
      const unknown = [...wanted.keys()].find(it => !known.has(it));
      if (unknown) throw new BadRequestException(`Space ${unknown} does not exist`);
    }
    const current = new Map(
      (await tx.select().from(spaceMembers).where(eq(spaceMembers.userId, userId)).for('update')).map(it => [it.spaceId, it.role]),
    );
    const removed = [...current.keys()].filter(it => !wanted.has(it));
    if (removed.length) await tx.delete(spaceMembers).where(and(eq(spaceMembers.userId, userId), inArray(spaceMembers.spaceId, removed)));
    for (const spaceId of removed) await publishSpaceMember(this.eventService, { spaceId, userId }, 'deleted', tx);
    for (const [spaceId, role] of wanted) {
      if (current.get(spaceId) === role) continue;
      await tx
        .insert(spaceMembers)
        .values({ spaceId, userId, role })
        // Also when a Space Admin added the user meanwhile: the admin's list is the one that stands.
        .onConflictDoUpdate({ target: [spaceMembers.spaceId, spaceMembers.userId], set: { role, updatedAt: new Date() } });
      await publishSpaceMember(this.eventService, { spaceId, userId }, current.has(spaceId) ? 'updated' : 'created', tx);
    }
  }

  private changed(id: string, op: 'created' | 'updated' | 'deleted', tx: Transaction): Promise<void> {
    return this.eventService.publish({ spaceId: null, entity: 'users', id, op }, tx);
  }
}
