import type { AuthLogin, PasswordResetConfirm, PasswordResetRequest, User } from '@localess/shared';
import { zAuthLogin, zPasswordResetConfirm, zPasswordResetRequest } from '@localess/shared/zod';
import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';

import type { UserEntity } from '../../shared/entities/user.entity.js';
import { AllowBeforePasswordChange, Public, SignedIn } from '../decorators.js';
import { CurrentUser } from '../request-context.js';
import { AuthService } from '../services/auth.service.js';
import { PasswordResetService } from '../services/password-reset.service.js';
import { SessionService } from '../services/session.service.js';
import { SignInThrottleService } from '../services/sign-in-throttle.service.js';
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie } from '../utils/session-cookie.js';

/** Login attempts per client IP per minute; LOCALESS_LOGIN_RATE_LIMIT overrides (read per request). */
const loginRateLimit = (): number => Number(process.env['LOCALESS_LOGIN_RATE_LIMIT'] ?? 10);

/** The 429 of a per-email limit (SignInThrottleService), shaped like the per-client one (app.factory.ts). */
function tooManyRequests(reply: FastifyReply, seconds: number): HttpException {
  void reply.header('retry-after', String(seconds));
  const minutes = Math.ceil(seconds / 60);
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      error: 'Too Many Requests',
      message: `Rate limit exceeded, retry in ${minutes} minute${minutes === 1 ? '' : 's'}`,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionService: SessionService,
    private readonly passwordResetService: PasswordResetService,
    private readonly signInThrottleService: SignInThrottleService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: loginRateLimit, timeWindow: '1 minute' } })
  async login(
    @Body({ schema: zAuthLogin }) body: AuthLogin,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ user: User }> {
    const wait = this.signInThrottleService.loginRetryAfter(body.email);
    if (wait) throw tooManyRequests(reply, wait);
    const user = await this.authService.verifyCredentials(body.email, body.password).catch((error: unknown) => {
      if (error instanceof UnauthorizedException) this.signInThrottleService.recordLoginFailure(body.email);
      throw error;
    });
    this.signInThrottleService.clearLoginFailures(body.email);
    const { token, expiresAt } = await this.sessionService.create(user.id, { userAgent: request.headers['user-agent'], ip: request.ip });
    setSessionCookie(request, reply, token, expiresAt);
    return { user: await this.authService.toUser(user) };
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    const session = await this.sessionService.resolve(request.cookies?.[SESSION_COOKIE]);
    if (session) await this.sessionService.revoke(session.id);
    clearSessionCookie(reply);
  }

  @Public()
  @Post('password-reset/request')
  @HttpCode(204)
  @RouteConfig({ rateLimit: { max: loginRateLimit, timeWindow: '1 minute' } })
  async requestPasswordReset(
    @Body({ schema: zPasswordResetRequest }) body: PasswordResetRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const wait = this.signInThrottleService.takeResetRequest(body.email);
    if (wait) throw tooManyRequests(reply, wait);
    await this.passwordResetService.request(body.email);
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(204)
  @RouteConfig({ rateLimit: { max: loginRateLimit, timeWindow: '1 minute' } })
  async confirmPasswordReset(@Body({ schema: zPasswordResetConfirm }) body: PasswordResetConfirm): Promise<void> {
    await this.passwordResetService.confirm(body.token, body.password);
  }

  /** The signed-in user, with their role (and `passwordChangeRequired`, which the web answers with its form). */
  @SignedIn()
  @AllowBeforePasswordChange()
  @Get('me')
  async me(@CurrentUser() user: UserEntity): Promise<{ user: User }> {
    return { user: await this.authService.toUser(user) };
  }
}
