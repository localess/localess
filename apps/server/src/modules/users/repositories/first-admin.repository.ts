import { DEFAULT_LOCALE } from '@localess/shared';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../../infra/database/database.module.js';
import { newUuid } from '../../../infra/database/id.js';
import { spaceLocales, spaces, userCredentials, users } from '../../../infra/database/schema.js';
import { isUniqueViolation, type Transaction, transaction, USERS_EMAIL_INDEX } from '../../../infra/database/transaction.js';
import { createPreviewToken } from '../../../shared/data-rules/space-tokens.js';

// Arbitrary constant shared by every Localess instance (as the migration lock), so concurrent boots create one first admin.
const FIRST_ADMIN_LOCK_ID = 7_210_432;

type NewAdmin = { email: string; displayName: string; passwordHash: string; passwordChangeRequired: boolean };

/**
 * The first administrator and the starter space. Needs the database only (no events): the CLI (`admin:create`) runs
 * it without the HTTP app.
 */
@Injectable()
export class FirstAdminRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  countUsers(): Promise<number> {
    return this.db.$count(users);
  }

  /** Case-insensitive. */
  async existsEmail(email: string): Promise<boolean> {
    return (await this.db.$count(users, sql`lower(${users.email}) = ${email.toLowerCase()}`)) > 0;
  }

  /**
   * The boot's first admin: created only while the database has no users, checked under a lock in the same transaction,
   * so instances booting at the same moment on an empty database create one (the others get `undefined` and boot on).
   */
  createFirstAdmin(admin: NewAdmin): Promise<{ userId: string; spaceId: string } | undefined> {
    return transaction(this.db, undefined, async t => {
      await t.execute(sql`select pg_advisory_xact_lock(${FIRST_ADMIN_LOCK_ID})`);
      if ((await t.$count(users)) > 0) return undefined;
      return this.insertWithStarterSpace(admin, t);
    });
  }

  /**
   * The admin with an argon2id password (`passwordChangeRequired`: to be replaced at first sign-in), and the "Hello World"
   * space with the default locale and its preview token, in one transaction. The email taken meanwhile (the service
   * checked it first) is a `ConflictException`, and nothing is created.
   */
  async createWithStarterSpace(admin: NewAdmin, tx?: Transaction): Promise<{ userId: string; spaceId: string }> {
    try {
      return await this.insertWithStarterSpace(admin, tx);
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_INDEX)) throw new ConflictException(`A user with the email ${admin.email} already exists`);
      throw error;
    }
  }

  private insertWithStarterSpace(admin: NewAdmin, tx?: Transaction): Promise<{ userId: string; spaceId: string }> {
    return transaction(this.db, tx, async t => {
      const [user] = await t
        .insert(users)
        .values({
          id: newUuid(),
          email: admin.email,
          emailVerified: true,
          displayName: admin.displayName,
          role: 'admin',
        })
        .returning({ id: users.id });
      await t.insert(userCredentials).values({
        userId: user.id,
        passwordHash: admin.passwordHash,
        hashAlgo: 'argon2id',
        passwordChangeRequired: admin.passwordChangeRequired,
      });
      const spaceId = newUuid();
      await t.insert(spaces).values({ id: spaceId, name: 'Hello World', defaultLocaleId: DEFAULT_LOCALE.id });
      await t.insert(spaceLocales).values({ spaceId, localeId: DEFAULT_LOCALE.id, position: 0 });
      await createPreviewToken(t, spaceId);
      return { userId: user.id, spaceId };
    });
  }
}
