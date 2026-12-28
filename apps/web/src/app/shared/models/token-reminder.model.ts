import { hasRole, Page, SPACE_ADMINS, Token, UserRole } from '@localess/shared';

/*
 * What to say to whoever takes token access away from someone. A token belongs to its space and works on when a person
 * leaves (docs/auth-tokens.md), so a former Space Admin may still know values: to check by hand.
 */

export interface TokenReminder {
  title: string;
  text: string;
  /** The tokens to name, with how many more there are. */
  tokens?: Pick<Token, 'id' | 'name' | 'hint'>[];
  more?: number;
  /** What to do about it, below. */
  hint?: string;
}

/** Whether the role reads and makes API tokens. */
export const managesTokens = (role: UserRole | null | undefined): boolean => hasRole({ role }, SPACE_ADMINS);

/** How many management tokens the reminder names. */
export const REMINDER_TOKENS = 5;

/**
 * Someone stops being a Space Admin of the space: names the management tokens they created there, whose values they alone
 * were shown. `created` is missing when these could not be read.
 */
export function spaceTokenReminder({ name, own }: { name: string; own: boolean }, created?: Page<Token>): TokenReminder {
  const [who, they] = own ? ['You', 'you'] : [name, 'they'];
  const reminder: TokenReminder = {
    title: 'Tokens of this space keep working.',
    text: `${who} could copy every public and preview token here, and may have management tokens.`,
    hint: `Regenerate or delete the ones ${they} should not use any more.`,
  };
  if (!created) return reminder;
  // Tokens from before creators were recorded name nobody: this can not say that there are none.
  if (created.total === 0)
    return {
      ...reminder,
      text: `No management token here names ${own ? 'you' : name} as its creator, but ${they} could copy every public and preview token.`,
    };
  return {
    ...reminder,
    text: `${who} created these management tokens and may still have them. ${own ? 'You' : 'They'} could also copy every public and preview token here.`,
    tokens: created.items,
    more: created.total - created.items.length,
  };
}

export interface TokenAccess {
  /** The global role. */
  role?: UserRole | null;
  spaceMembers?: readonly { spaceId: string; role: UserRole }[];
}

/**
 * A user's access changes from `before` to `after` (`null`: the account goes, or is disabled): the spaces whose tokens they
 * no longer manage, for Admin → Users. `undefined`: there is none.
 */
export function lostTokenAccess(before: TokenAccess, after: TokenAccess | null): 'every' | 'other' | string[] | undefined {
  if (managesTokens(after?.role)) return undefined;
  const managed = (access: TokenAccess | null) => (access?.spaceMembers ?? []).filter(it => managesTokens(it.role)).map(it => it.spaceId);
  const kept = managed(after);
  if (managesTokens(before.role)) return kept.length ? 'other' : 'every';
  const lost = managed(before).filter(it => !kept.includes(it));
  return lost.length ? lost : undefined;
}

/** How many spaces the reminder names before it counts them. */
const SPACES_NAMED = 3;

/** The reminder of Admin → Users: names the spaces, not each token. `nameOf`: a space's name by its id. */
export function userTokenReminder(name: string, lost: 'every' | 'other' | string[], nameOf: (spaceId: string) => string): TokenReminder {
  return {
    title: 'Tokens of a space keep working.',
    text: `${name} could copy the tokens of ${spacesText(lost, nameOf)} and may still have some. Check them under Space Settings → Access Tokens.`,
  };
}

function spacesText(lost: 'every' | 'other' | string[], nameOf: (spaceId: string) => string): string {
  if (lost === 'every') return 'every space';
  if (lost === 'other') return 'the spaces they no longer manage';
  const names = lost.map(nameOf).sort((a, b) => a.localeCompare(b));
  const more = names.length - SPACES_NAMED;
  const parts = more > 0 ? [...names.slice(0, SPACES_NAMED), `${more} more ${more === 1 ? 'space' : 'spaces'}`] : names;
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
}
