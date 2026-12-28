import { Page, Token } from '@localess/shared';

import { lostTokenAccess, spaceTokenReminder, userTokenReminder } from './token-reminder.model';

const page = (names: string[], total = names.length): Page<Token> => ({
  items: names.map(name => ({ id: name, name, hint: 'mgt_…abcd' }) as Token),
  page: 0,
  size: 5,
  total,
});

describe('spaceTokenReminder()', () => {
  const mia = { name: 'Mia', own: false };

  it('names the management tokens they created, and counts the rest', () => {
    const reminder = spaceTokenReminder(mia, page(['CI', 'CLI'], 9));

    expect(reminder.text).toBe(
      'Mia created these management tokens and may still have them. They could also copy every public and preview token here.',
    );
    expect(reminder.tokens?.map(it => it.name)).toEqual(['CI', 'CLI']);
    expect(reminder.more).toBe(7);
  });

  it('does not claim there are none: tokens from before creators were recorded name nobody', () => {
    const reminder = spaceTokenReminder(mia, page([]));

    expect(reminder.text).toBe('No management token here names Mia as its creator, but they could copy every public and preview token.');
    expect(reminder.tokens).toBeUndefined();
  });

  it('still reminds when the tokens could not be read', () => {
    expect(spaceTokenReminder(mia).text).toBe('Mia could copy every public and preview token here, and may have management tokens.');
  });

  it('speaks to the user about themselves', () => {
    const me = { name: 'Me', own: true };
    expect(spaceTokenReminder(me, page(['CI'])).text).toMatch(/^You created these .* You could also copy/);
    expect(spaceTokenReminder(me, page([])).text).toContain('names you as its creator, but you could copy');
    expect(spaceTokenReminder(me).hint).toBe('Regenerate or delete the ones you should not use any more.');
  });
});

describe('lostTokenAccess()', () => {
  const admins = (...ids: string[]) => ids.map(spaceId => ({ spaceId, role: 'space_admin' as const }));

  it('finds the spaces whose Space Admin they no longer are, by a lower role or a removed one', () => {
    const before = {
      role: 'viewer' as const,
      spaceMembers: [...admins('shop', 'docs', 'blog'), { spaceId: 'x', role: 'editor' as const }],
    };
    expect(lostTokenAccess(before, { role: 'viewer', spaceMembers: [...admins('shop'), { spaceId: 'docs', role: 'editor' }] })).toEqual([
      'docs',
      'blog',
    ]);
    expect(lostTokenAccess(before, null)).toEqual(['shop', 'docs', 'blog']);
  });

  it('is every space for a global role that goes, or all but those they still manage', () => {
    for (const role of ['admin', 'space_admin'] as const) {
      expect(lostTokenAccess({ role }, { role: 'editor' })).toBe('every');
      expect(lostTokenAccess({ role }, { role: null, spaceMembers: admins('shop') })).toBe('other');
      expect(lostTokenAccess({ role }, null)).toBe('every');
    }
  });

  it('is nothing while they still manage them, or never did', () => {
    expect(lostTokenAccess({ role: 'admin' }, { role: 'space_admin' })).toBeUndefined();
    expect(lostTokenAccess({ spaceMembers: admins('shop') }, { role: 'space_admin', spaceMembers: [] })).toBeUndefined();
    expect(lostTokenAccess({ spaceMembers: admins('shop') }, { spaceMembers: admins('shop', 'docs') })).toBeUndefined();
    expect(lostTokenAccess({ role: 'developer' }, null)).toBeUndefined();
    expect(lostTokenAccess({}, null)).toBeUndefined();
  });
});

describe('userTokenReminder()', () => {
  const where = (lost: Parameters<typeof userTokenReminder>[1]) =>
    /the tokens of (.*) and may still have some\./.exec(userTokenReminder('Mia', lost, id => id.toUpperCase()).text)?.[1];

  it('names up to three spaces, by name, and counts the rest', () => {
    expect(where(['shop'])).toBe('SHOP');
    expect(where(['shop', 'docs'])).toBe('DOCS and SHOP');
    expect(where(['c', 'b', 'a'])).toBe('A, B and C');
    expect(where(['d', 'c', 'b', 'a'])).toBe('A, B, C and 1 more space');
    expect(where(['e', 'd', 'c', 'b', 'a'])).toBe('A, B, C and 2 more spaces');
    expect(where('every')).toBe('every space');
    expect(where('other')).toBe('the spaces they no longer manage');
  });
});
