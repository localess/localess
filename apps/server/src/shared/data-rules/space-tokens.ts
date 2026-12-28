import { TokenType } from '@localess/shared';
import { sql } from 'drizzle-orm';

import { newUuid } from '../../infra/database/id.js';
import { tokens } from '../../infra/database/schema.js';
import type { Transaction } from '../../infra/database/transaction.js';
import { newApiToken, tokenColumns } from '../utils/api-token-format.js';

/*
 * The system token of a space (docs/auth-tokens.md): the preview token the app opens the CDN API with (Links, Draft and
 * Published JSON), so these work without setting anything up. Whoever inserts a space (the spaces module, the starter
 * space, the Firebase import) writes it in the same transaction; a space from before it got one gets it when a link is
 * first opened. Not cached, so a link opened right after a save shows the save.
 */

export const SYSTEM_TOKEN_NAME = 'System Preview Token';

/** Answers the new token's id; `undefined` when the space has its system token already (also one written at the same time). */
export async function createSystemToken(tx: Transaction, spaceId: string): Promise<string | undefined> {
  const [created] = await tx
    .insert(tokens)
    .values({
      id: newUuid(),
      spaceId,
      type: TokenType.PREVIEW,
      name: SYSTEM_TOKEN_NAME,
      cacheTtl: 0,
      system: true,
      ...tokenColumns(TokenType.PREVIEW, newApiToken(TokenType.PREVIEW)),
    })
    .onConflictDoNothing({ target: tokens.spaceId, where: sql`${tokens.system}` })
    .returning({ id: tokens.id });
  return created?.id;
}
