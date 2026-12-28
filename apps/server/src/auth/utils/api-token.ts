import type { TokenType } from '@localess/shared';

/** A space API token as the public APIs see it. */
export interface ApiToken {
  /** The row's UUID, not the value. */
  id: string;
  type: TokenType;
  cacheTtl: number | null;
  /** A link the app opened (`tmp_…`), valid for an hour: read as a preview token, and no answer to it may be stored. */
  temporary?: true;
}
