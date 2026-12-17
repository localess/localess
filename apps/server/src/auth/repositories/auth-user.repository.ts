import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { DATABASE, type Database } from '../../infra/database/database.module.js';
import { isUuid } from '../../infra/database/id.js';
import { userCredentials, users } from '../../infra/database/schema.js';
import { type Transaction, transaction } from '../../infra/database/transaction.js';
import { voidPasswordResetLinks } from '../../shared/data-rules/password-reset-links.js';
import type { UserEntity } from '../../shared/entities/user.entity.js';
import type { UserCredentialEntity } from '../../shared/entities/user-credential.entity.js';
import { USER_SIGN_IN, type UserWithSignIn } from '../../shared/queries/user.query.js';

/** Users and their passwords, as sign-in and password reset need them. */
@Injectable()
export class AuthUserRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findById(id: string): Promise<UserEntity | undefined> {
    if (!isUuid(id)) return undefined;
    const [user] = await this.db.select().from(users).where(eq(users.id, id));
    return user;
  }

  /** Case-insensitive. */
  async findByEmail(email: string): Promise<UserEntity | undefined> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
    return user;
  }

  async findCredential(userId: string): Promise<UserCredentialEntity | undefined> {
    const [credential] = await this.db.select().from(userCredentials).where(eq(userCredentials.userId, userId));
    return credential;
  }

  /** The user with how they sign in (`USER_SIGN_IN`), as `/api/auth/me` answers them. */
  findOneWithSignIn(userId: string): Promise<UserWithSignIn | undefined> {
    return this.db.query.users.findFirst({ where: eq(users.id, userId), with: USER_SIGN_IN });
  }

  /**
   * Sets (or replaces) the user's argon2id password hash: one they chose, so no change is required any more. Their
   * other unused reset links go (the one just used is already marked).
   */
  setPasswordHash(userId: string, passwordHash: string, tx?: Transaction): Promise<void> {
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
}
