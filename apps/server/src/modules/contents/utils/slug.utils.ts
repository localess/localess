import { randomInt } from 'node:crypto';

import { CONTENT_SLUG_MAX_LENGTH, ITEM_NAME_MAX_LENGTH } from '@localess/shared';

import { cutText } from '../../../shared/utils/cut-text.js';

/** Five random lowercase letters and digits, for a clone's name and slug. */
export const randomSuffix = (): string => Array.from({ length: 5 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[randomInt(36)]).join('');

/** `slug-suffix`, the slug shortened when the two together would be longer than a slug may be. */
export const suffixedSlug = (slug: string, suffix: string): string => {
  const room = CONTENT_SLUG_MAX_LENGTH - suffix.length - 1;
  return `${slug.length > room ? slug.slice(0, room).replace(/[-_]+$/, '') : slug}-${suffix}`;
};

/** `name suffix`, the name shortened when the two together would be longer than a name may be. */
export const suffixedName = (name: string, suffix: string): string =>
  `${cutText(name, ITEM_NAME_MAX_LENGTH - suffix.length - 1)} ${suffix}`;
