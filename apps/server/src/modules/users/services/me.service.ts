import type { MeEmailUpdate, MePasswordUpdate, MeUpdate, User } from '@localess/shared';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';

import { AuthService } from '../../../auth/services/auth.service.js';
import { RECENT_SIGN_IN_REQUIRED, SessionService } from '../../../auth/services/session.service.js';
import { hashPassword } from '../../../auth/utils/password.js';
import { APP_CONFIG, type AppConfig } from '../../../infra/config/config.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { MailService } from '../../../shared/services/mail.service.js';
import { removeInitialAdminFile } from '../../../shared/utils/initial-admin-file.js';
import { UserRepository, type UserUpdate as UserValues } from '../repositories/user.repository.js';
import { UserService } from './user.service.js';

/**
 * The signed-in user's own profile: name and photo, email (with the current password), password.
 */
@Injectable()
export class MeService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly userService: UserService,
    private readonly authService: AuthService,
    private readonly sessionService: SessionService,
    private readonly mailService: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** A field left out is kept; `''` or `null` clears it. */
  async updateProfile(user: UserEntity, input: MeUpdate): Promise<User> {
    return this.updated(user.id, {
      ...(input.displayName !== undefined ? { displayName: input.displayName || null } : {}),
      ...(input.photoUrl !== undefined ? { photoUrl: input.photoUrl || null } : {}),
    });
  }

  /**
   * A new email (unverified), after `confirmIdentity`. Every other session ends, and the old address is told (with
   * SMTP).
   */
  async updateEmail(user: UserEntity, sessionId: string, input: MeEmailUpdate): Promise<User> {
    await this.confirmIdentity(user, sessionId, input.currentPassword, 'Sign in again to change your email');
    if (await this.userRepository.existsByEmail(input.email, user.id)) throw new ConflictException('A user with this email already exists');
    const updated = await this.updated(user.id, { email: input.email, emailVerified: false });
    await this.sessionService.revokeAllForUser(user.id, sessionId);
    if (user.email.toLowerCase() !== input.email.toLowerCase()) {
      this.mailService.sendInBackground(
        {
          to: user.email,
          subject: 'Your Localess email was changed',
          text:
            `The email of your Localess account${this.config.publicUrl ? ` at ${this.config.publicUrl}` : ''} was changed ` +
            `from ${user.email} to ${input.email}.\n\nIf it wasn't you, ask an administrator to restore it.`,
        },
        `Email change notice to user ${user.id}`,
      );
    }
    return updated;
  }

  /**
   * Changing the password signs out every other session. The new one must differ from the current one (a password
   * someone else chose must really be replaced); it is the user's own, so no change is required any more, and the
   * generated first admin's `initial-admin-password` file goes.
   */
  async updatePassword(user: UserEntity, sessionId: string, input: MePasswordUpdate): Promise<void> {
    await this.confirmIdentity(user, sessionId, input.currentPassword, 'Sign in again to set a password');
    if (input.currentPassword !== undefined && input.newPassword === input.currentPassword) {
      throw new BadRequestException('The new password must differ from the current one');
    }
    await this.userRepository.updatePasswordHash(user.id, await hashPassword(input.newPassword));
    await this.sessionService.revokeAllForUser(user.id, sessionId);
    await removeInitialAdminFile(this.config.dataDir, user.email);
  }

  /**
   * Before changing how the account is reached (email, password): the current password, or, for an account without one
   * (Google, Microsoft), a session signed in within the last minutes (403 `RECENT_SIGN_IN_REQUIRED`). Otherwise a
   * borrowed session could set a password, or move the email and reset one, and sign in on its own later.
   */
  private async confirmIdentity(user: UserEntity, sessionId: string, currentPassword: string | undefined, message: string): Promise<void> {
    if (await this.authService.confirmCurrentPassword(user, currentPassword)) return;
    if (!(await this.sessionService.isRecent(sessionId))) {
      throw new ForbiddenException({ statusCode: 403, error: RECENT_SIGN_IN_REQUIRED, message });
    }
  }

  /** The signed-in user exists (the session resolved to them); re-read after the write. */
  private async updated(id: string, values: UserValues): Promise<User> {
    await this.userRepository.update(id, values);
    return this.userService.findOne(id);
  }
}
