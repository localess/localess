import type { Page, PasswordResetLink, User, UserAdd, UserPageable, UserStatusUpdate, UserUpdate } from '@localess/shared';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { PasswordResetService } from '../../../auth/services/password-reset.service.js';
import { hashPassword } from '../../../auth/utils/password.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import type { UserWithAccess } from '../../../shared/queries/user.query.js';
import { toUser } from '../../../shared/transformers/user.transformer.js';
import { toPage } from '../../../shared/utils/paging.js';
import { EMAIL_TAKEN, UserRepository } from '../repositories/user.repository.js';

/**
 * Admin → Users (`ADMINS` only, on the controller): a global role per user, and space roles on top of
 * it. At least one active admin always remains (`UserRepository`), and nobody disables themselves.
 */
@Injectable()
export class UserService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly passwordResetService: PasswordResetService,
  ) {}

  /** One page of Admin → Users. */
  async findAll(query: UserPageable): Promise<Page<User>> {
    const [rows, total] = await Promise.all([this.userRepository.findAll(query), this.userRepository.findAllCount(query)]);
    return toPage(rows, total, query, toUser);
  }

  async findOne(id: string): Promise<User> {
    return toUser(await this.requireUser(id));
  }

  /**
   * Adds a user with the global role and space roles given (none: no access yet); the email is free (409 otherwise). With a password, the
   * admin chose it, so the user must replace it at first sign-in unless `passwordChangeRequired` is `false`; without
   * one, a password reset link sets their first password.
   */
  async create(input: UserAdd): Promise<User> {
    if (await this.userRepository.existsByEmail(input.email)) throw new ConflictException(EMAIL_TAKEN);
    const id = await this.userRepository.create(
      { email: input.email, emailVerified: false, displayName: input.displayName || null, role: input.role ?? null },
      input.password ? { hash: await hashPassword(input.password), changeRequired: input.passwordChangeRequired ?? true } : undefined,
      input.spaceMembers,
    );
    return this.findOne(id);
  }

  /**
   * A user's global role (`null`: none) and, when given, the whole list of their space roles. The last
   * active admin keeps theirs (`UserRepository`).
   */
  async update(id: string, input: UserUpdate): Promise<User> {
    await this.requireUser(id);
    await this.userRepository.update(id, { role: input.role }, input.spaceMembers);
    return this.findOne(id);
  }

  /** Blocks (or restores) sign-in; disabling signs the user out at once. Nobody disables themselves. */
  async updateStatus(caller: UserEntity, id: string, input: UserStatusUpdate): Promise<User> {
    const target = await this.requireUser(id);
    // An admin disabling themselves could lock the install out of user management.
    if (caller.id === target.id) throw new ForbiddenException();
    await this.userRepository.updateStatus(id, input.disabled);
    return this.findOne(id);
  }

  /** A one-hour reset link for another user, at the app's public `origin`. */
  async createPasswordResetLink(id: string, origin: string): Promise<PasswordResetLink> {
    const link = await this.passwordResetService.createLink(await this.requireUser(id), origin);
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  /** Sessions, credentials and identities cascade. */
  async remove(id: string): Promise<void> {
    await this.requireUser(id);
    await this.userRepository.delete(id);
  }

  private async requireUser(id: string): Promise<UserWithAccess> {
    const user = await this.userRepository.findOne(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }
}
