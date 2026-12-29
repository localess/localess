import { describe, expect, it } from 'vitest';

import { SPACE_ROLES, USER_ROLES } from './models/user.model.js';
import { ADMINS, ANY_ROLE, CONTENT_WRITERS, DEVELOPERS, hasRole, highestRole, SPACE_ADMINS } from './roles.js';

describe('hasRole', () => {
  it('takes one role or a list', () => {
    expect(hasRole({ role: 'editor' }, 'editor')).toBe(true);
    expect(hasRole({ role: 'editor' }, 'admin')).toBe(false);
    expect(hasRole({ role: 'editor' }, CONTENT_WRITERS)).toBe(true);
    expect(hasRole({ role: 'viewer' }, CONTENT_WRITERS)).toBe(false);
  });

  it('never lets in a user without a role, or no user', () => {
    expect(hasRole({ role: null }, ANY_ROLE)).toBe(false);
    expect(hasRole({}, ANY_ROLE)).toBe(false);
    expect(hasRole(undefined, ANY_ROLE)).toBe(false);
  });

  it('lets an admin in only where a list names it (every list does)', () => {
    for (const list of [ANY_ROLE, CONTENT_WRITERS, DEVELOPERS, SPACE_ADMINS, ADMINS]) expect(hasRole({ role: 'admin' }, list)).toBe(true);
  });
});

describe('the role lists', () => {
  it('nest: each one is the next with one role more', () => {
    const lists = [ANY_ROLE, CONTENT_WRITERS, DEVELOPERS, SPACE_ADMINS, ADMINS];
    for (let i = 1; i < lists.length; i++) {
      expect(lists[i - 1].length - lists[i].length).toBe(1);
      for (const role of lists[i]) expect(lists[i - 1]).toContain(role);
    }
  });

  it('ANY_ROLE is every role', () => {
    expect([...ANY_ROLE].sort()).toEqual([...USER_ROLES].sort());
  });

  it('USER_ROLES is ordered highest first: the higher role is in every list the lower one is in, and in one more', () => {
    const lists = [ANY_ROLE, CONTENT_WRITERS, DEVELOPERS, SPACE_ADMINS, ADMINS];
    const count = (role: (typeof USER_ROLES)[number]) => lists.filter(list => hasRole({ role }, list)).length;
    expect(USER_ROLES.map(count)).toEqual([5, 4, 3, 2, 1]);
  });

  it('a space role is any but admin', () => {
    expect([...SPACE_ROLES, 'admin'].sort()).toEqual([...USER_ROLES].sort());
  });
});

describe('highestRole', () => {
  it('is the higher of the two, whichever comes first', () => {
    expect(highestRole('viewer', 'editor')).toBe('editor');
    expect(highestRole('editor', 'viewer')).toBe('editor');
    expect(highestRole('admin', 'space_admin')).toBe('admin');
    expect(highestRole('developer', 'developer')).toBe('developer');
  });

  it('is the only one given, or null for none', () => {
    expect(highestRole(null, 'viewer')).toBe('viewer');
    expect(highestRole('viewer', undefined)).toBe('viewer');
    expect(highestRole(null, undefined)).toBeNull();
  });
});
