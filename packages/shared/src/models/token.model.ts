import type { Timestamp } from './timestamp.js';

/** What a space API token is for; its value starts with the type's prefix (`pub_`, `prv_`, `mgt_`). */
export enum TokenType {
  /** Published content and translations on the CDN API; safe in browser code. */
  PUBLIC = 'public',
  /** Drafts and published on the CDN API: preview sites, the Visual Editor. */
  PREVIEW = 'preview',
  /** The Management API (CLI, CI), `Authorization: Bearer` only; stored hashed, shown once. */
  MANAGEMENT = 'management',
}

/** A space API token. */
export interface Token {
  id: string;
  type: TokenType;
  name: string;
  /** The prefix and the last 4 characters of the value, e.g. `mgt_…aB3x`. */
  hint: string;
  /** The value: always for public and preview tokens; for management tokens only in the create and regenerate responses. */
  token?: string;
  /** Seconds the `cv` redirect is cached (0: not cached); absent: the default. Public and preview only. */
  cacheTtl?: number;
  /** Who created it, or last regenerated it; absent when unknown (a token from before this was recorded) or the user is deleted. */
  createdBy?: TokenCreator;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/** Who created a token, with whether they may still manage the space's tokens: someone who may not can still know its value. */
export interface TokenCreator {
  id: string;
  email: string;
  displayName?: string;
  disabled: boolean;
  /** Whether they are a Space Admin of the space today, by a role in it or a global one. */
  spaceAdmin: boolean;
}

/**
 * What the app opens a link into the CDN API with (Links, Draft JSON, Published JSON): a value of its own per link (`tmp_…`),
 * that reads the space, drafts included, until `expiresAt`. Not an API token: it is in no list, and the SDK and the CLI refuse it.
 */
export interface TemporaryToken {
  token: string;
  expiresAt: Timestamp;
}
