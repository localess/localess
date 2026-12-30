import { Injectable, OnModuleInit } from '@nestjs/common';

import { BackgroundJobService } from '../../shared/services/background-job.service.js';
import { PasswordResetTokenRepository } from '../repositories/password-reset-token.repository.js';
import { SessionRepository } from '../repositories/session.repository.js';
import { TemporaryTokenService } from './temporary-token.service.js';

const HOUR = 60 * 60 * 1000;
/** A reset link that expired less than this long ago still answers "expired" rather than "unknown". */
const RESET_TOKEN_GRACE_MS = 24 * HOUR;

/**
 * Deletes what sign-in leaves behind: sessions past their expiry (a session that is not signed out just expires),
 * reset links that were used or expired over a day ago, and the expired tokens of links opened into the CDN API. A
 * background job.
 */
@Injectable()
export class AuthCleanupService implements OnModuleInit {
  constructor(
    private readonly sessionRepository: SessionRepository,
    private readonly passwordResetTokenRepository: PasswordResetTokenRepository,
    private readonly temporaryTokenService: TemporaryTokenService,
    private readonly backgroundJobService: BackgroundJobService,
  ) {}

  onModuleInit(): void {
    this.backgroundJobService.register({ name: 'auth-cleanup', run: () => this.cleanup() });
  }

  async cleanup(): Promise<void> {
    const now = new Date();
    await this.sessionRepository.deleteExpiredBefore(now);
    await this.passwordResetTokenRepository.deleteSpent(new Date(now.getTime() - RESET_TOKEN_GRACE_MS));
    await this.temporaryTokenService.removeExpired(now);
  }
}
