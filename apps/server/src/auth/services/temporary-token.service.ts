import type { TemporaryToken } from '@localess/shared';
import { CONTENT_WRITERS, hasRole, TokenType } from '@localess/shared';
import { Injectable } from '@nestjs/common';

import { newUuid } from '../../infra/database/id.js';
import { newApiToken, TEMPORARY } from '../../shared/utils/api-token-format.js';
import { TemporaryTokenRepository } from '../repositories/temporary-token.repository.js';
import type { ApiToken } from '../utils/api-token.js';
import { hashToken } from '../utils/token-hash.js';
import { SpaceAccessService } from './space-access.service.js';

export const TEMPORARY_TOKEN_TTL_MS = 60 * 60 * 1000;
/** A token with no more than this left is not given out again: a link just opened works for at least this long. */
export const TEMPORARY_TOKEN_RENEW_MS = 15 * 60 * 1000;

/**
 * The tokens of the links the app opens into the CDN API (Links, Draft JSON, Published JSON): valid for one hour, so
 * a saved link does not keep reading drafts (docs/auth-tokens.md).
 */
@Injectable()
export class TemporaryTokenService {
  constructor(
    private readonly temporaryTokenRepository: TemporaryTokenRepository,
    private readonly spaceAccessService: SpaceAccessService,
  ) {}

  /**
   * The user's token in the space: the one they have, until it is about to expire (`TEMPORARY_TOKEN_RENEW_MS`), then a new
   * one, beside which the old one lasts to its end. The caller checks that the space exists and that `userId` may read its
   * drafts.
   */
  async findOrCreate(spaceId: string, userId: string): Promise<TemporaryToken> {
    const now = Date.now();
    const value = newApiToken(TEMPORARY);
    const { token, expiresAt } = await this.temporaryTokenRepository.findOrCreate(
      { id: newUuid(), spaceId, userId, token: value, tokenHash: hashToken(value), expiresAt: new Date(now + TEMPORARY_TOKEN_TTL_MS) },
      new Date(now + TEMPORARY_TOKEN_RENEW_MS),
    );
    return { token, expiresAt: expiresAt.toISOString() };
  }

  /**
   * As the CDN API reads it: a preview token whose `cv` redirect is not cached. Looked up every time, unlike the space's
   * tokens, with its user: it works only while they could still create one (`CONTENT_WRITERS` in the space, not disabled),
   * so it ends with their access, not up to an hour later.
   */
  async findActive(spaceId: string, value: string): Promise<ApiToken | undefined> {
    const found = await this.temporaryTokenRepository.findActive(spaceId, hashToken(value), new Date());
    if (!found || found.user.disabled) return undefined;
    const role = await this.spaceAccessService.findRole(found.user, spaceId);
    if (!hasRole({ role }, CONTENT_WRITERS)) return undefined;
    return { id: found.id, type: TokenType.PREVIEW, cacheTtl: 0, temporary: true };
  }

  removeExpired(now: Date): Promise<void> {
    return this.temporaryTokenRepository.deleteExpiredBefore(now);
  }
}
