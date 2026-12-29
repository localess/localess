import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { ApiTokenModule } from './api-token.module.js';
import { AuthGuard } from './auth.guard.js';
import { AppConfigController } from './controllers/app-config.controller.js';
import { AuthController } from './controllers/auth.controller.js';
import { AuthUserRepository } from './repositories/auth-user.repository.js';
import { PasswordResetTokenRepository } from './repositories/password-reset-token.repository.js';
import { SessionRepository } from './repositories/session.repository.js';
import { AuthService } from './services/auth.service.js';
import { AuthCleanupService } from './services/auth-cleanup.service.js';
import { PasswordResetService } from './services/password-reset.service.js';
import { SessionService } from './services/session.service.js';
import { SignInThrottleService } from './services/sign-in-throttle.service.js';
import { SpaceAccessModule } from './space-access.module.js';

/**
 * Sign-in for the App API (docs/server/architecture.md): sessions, email + password, password reset, and the
 * global `AuthGuard`, with the user's role in each space (`SpaceAccessModule`). Exports what feature modules build on
 * (the users module: re-checking a password, signing a user out, reset links; the change streams and the list of
 * spaces: the role per space).
 */
@Module({
  imports: [ApiTokenModule, SpaceAccessModule],
  controllers: [AuthController, AppConfigController],
  providers: [
    AuthService,
    SessionService,
    PasswordResetService,
    SignInThrottleService,
    AuthCleanupService,
    SessionRepository,
    PasswordResetTokenRepository,
    AuthUserRepository,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, SessionService, PasswordResetService, SpaceAccessModule],
})
export class AuthModule {}
