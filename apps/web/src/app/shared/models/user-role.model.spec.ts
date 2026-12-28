import { USER_ROLES } from '@localess/shared';

import { hasNoEffect, NO_ROLE_OPTION, roleDescription, roleLabel, USER_ROLE_OPTIONS } from './user-role.model';

describe('USER_ROLE_OPTIONS', () => {
  it('offers every role once, least access first, each with a label and a description', () => {
    expect(USER_ROLE_OPTIONS.map(it => it.id)).toEqual([...USER_ROLES].reverse());
    for (const option of USER_ROLE_OPTIONS) {
      expect(option.label).toBeTruthy();
      expect(option.desc).toBeTruthy();
    }
  });

  it('labels a role, and no role as None', () => {
    expect(roleLabel('space_admin')).toBe('Space Admin');
    expect(roleLabel(null)).toBe('None');
    expect(roleLabel(undefined)).toBe('None');
  });

  it('describes a role; without one, that space roles still count', () => {
    expect(roleDescription('viewer')).toBe(USER_ROLE_OPTIONS.find(it => it.id === 'viewer')!.desc);
    expect(roleDescription(null)).toBe(NO_ROLE_OPTION.desc);
    expect(roleDescription(null)).toContain('except to spaces with a space role');
  });
});

describe('hasNoEffect()', () => {
  it('is a space role that is not higher than the global one', () => {
    expect(hasNoEffect('viewer', 'viewer')).toBe(true);
    expect(hasNoEffect('viewer', 'developer')).toBe(true);
    expect(hasNoEffect('space_admin', 'admin')).toBe(true);
    expect(hasNoEffect('editor', 'viewer')).toBe(false);
    expect(hasNoEffect('viewer', null)).toBe(false);
    expect(hasNoEffect('viewer', undefined)).toBe(false);
  });
});
