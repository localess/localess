import type { TemporaryToken } from '@localess/shared';
import { TokenType } from '@localess/shared';
import { Injectable } from '@nestjs/common';

import { newUuid } from '../../infra/database/id.js';
import { newApiToken, TEMPORARY } from '../../shared/utils/api-token-format.js';
import { TemporaryTokenRepository } from '../repositories/temporary-token.repository.js';
import type { ApiToken } from '../utils/api-token.js';
import { hashToken } from '../utils/token-hash.js';

export const TEMPORARY_TOKEN_TTL_MS = 60 * 60 * 1000;

/**
 * The tokens of the links the app opens into the CDN API (Links, Draft JSON, Published JSON): one per link, for one hour, so
 * a saved link does not keep reading drafts (docs/auth-tokens.md).
 */
@Injectable()
export class TemporaryTokenService {
  constructor(private readonly temporaryTokenRepository: TemporaryTokenRepository) {}

  /** The caller checks that the space exists and that `userId` may read its drafts. */
  async create(spaceId: string, userId: string): Promise<TemporaryToken> {
    const token = newApiToken(TEMPORARY);
    const expiresAt = new Date(Date.now() + TEMPORARY_TOKEN_TTL_MS);
    await this.temporaryTokenRepository.create({ id: newUuid(), spaceId, userId, tokenHash: hashToken(token), expiresAt });
    return { token, expiresAt: expiresAt.toISOString() };
  }

  /**
   * As the CDN API reads it: a preview token whose `cv` redirect is not cached. Looked up every time, unlike the space's
   * tokens, so it ends on the minute and with the user's account.
   */
  async findActive(spaceId: string, value: string): Promise<ApiToken | undefined> {
    const found = await this.temporaryTokenRepository.findActive(spaceId, hashToken(value), new Date());
    return found && { id: found.id, type: TokenType.PREVIEW, cacheTtl: 0, temporary: true };
  }

  removeExpired(now: Date): Promise<void> {
    return this.temporaryTokenRepository.deleteExpiredBefore(now);
  }
}
