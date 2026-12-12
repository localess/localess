import { randomBytes } from 'node:crypto';

import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';

import { APP_CONFIG, type AppConfig } from '../../infra/config/config.js';
import type { UserEntity } from '../../shared/entities/user.entity.js';
import { MailService } from '../../shared/services/mail.service.js';
import { removeInitialAdminFile } from '../../shared/utils/initial-admin-file.js';
import { AuthUserRepository } from '../repositories/auth-user.repository.js';
import { PasswordResetTokenRepository } from '../repositories/password-reset-token.repository.js';
import { hashPassword } from '../utils/password.js';
import { hashToken } from '../utils/token-hash.js';
import { SessionService } from './session.service.js';
import { SignInThrottleService } from './sign-in-throttle.service.js';

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
export const RESET_PATH = '/auth/reset/confirm';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly passwordResetTokenRepository: PasswordResetTokenRepository,
    private readonly authUserRepository: AuthUserRepository,
    private readonly sessionService: SessionService,
    private readonly mailService: MailService,
    private readonly signInThrottleService: SignInThrottleService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** A single-use link valid for one hour. Only the token's hash is stored. */
  async createLink(user: UserEntity, origin: string): Promise<{ url: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await this.passwordResetTokenRepository.create({ tokenHash: hashToken(token), userId: user.id, expiresAt });
    return { url: `${origin}${RESET_PATH}?token=${token}`, expiresAt };
  }

  /**
   * The "forgot password" form. Always succeeds from the caller's point of view, so it can't be used
   * to find out which emails have accounts. The emailed link is always on LOCALESS_PUBLIC_URL (required with SMTP),
   * never on the request's origin: that comes from Host / X-Forwarded-Host, which the caller chooses.
   */
  async request(email: string): Promise<void> {
    const user = await this.authUserRepository.findByEmail(email);
    if (!user || user.disabled) return;
    if (!this.mailService.enabled || !this.config.publicUrl) {
      this.logger.warn('Password reset requested but SMTP is not configured; an admin can create a reset link instead');
      return;
    }
    const { url } = await this.createLink(user, this.config.publicUrl);
    await this.mailService.send({
      to: user.email,
      subject: 'Reset your Localess password',
      text: `Someone asked to reset the password for ${user.email}.\n\nOpen this link within an hour to choose a new one:\n${url}\n\nIf it wasn't you, ignore this email.`,
    });
  }

  /**
   * Sets the new password (the user's own: no change required any more), burns the token, and signs the user out
   * everywhere. The generated first admin's `initial-admin-password` file goes with the password it held, and the
   * email's failed sign-ins and reset requests with it (the owner proved it is theirs).
   */
  async confirm(token: string, password: string): Promise<void> {
    const userId = await this.passwordResetTokenRepository.consume(hashToken(token), new Date());
    if (!userId) throw new BadRequestException('This reset link is invalid or has expired');
    await this.authUserRepository.setPasswordHash(userId, await hashPassword(password));
    await this.sessionService.revokeAllForUser(userId);
    const user = await this.authUserRepository.findById(userId);
    if (!user) return;
    this.signInThrottleService.clear(user.email);
    await removeInitialAdminFile(this.config.dataDir, user.email);
  }
}
