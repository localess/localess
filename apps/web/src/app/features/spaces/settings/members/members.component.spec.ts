import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NotificationService } from '@core/services/notification.service';
import { SpaceStore } from '@core/stores/space.store';
import { UserStore } from '@core/stores/user.store';
import { SpaceMember, SpaceRole, User, UserRole } from '@localess/shared';
import { HlmDialogService } from '@spartan-ng/helm/dialog';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { MemberTokenReminderService } from './member-token-reminder.service';
import { MembersComponent, toMemberRow } from './members.component';
import { SpaceMemberService } from './space-member.service';

function user(role?: UserRole, spaceRole?: SpaceRole, overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
    email: 'member@example.com',
    ...(role ? { role } : {}),
    spaceMembers: spaceRole ? [{ spaceId: 'space-1', userId: 'u1', role: spaceRole } as SpaceMember] : [],
    ...overrides,
  } as User;
}

describe('toMemberRow()', () => {
  it('takes the higher role, and says where it comes from and what the other one is', () => {
    expect(toMemberRow(user(undefined, 'editor'))).toMatchObject({ role: 'editor', source: 'Space role', canEdit: true });
    expect(toMemberRow(user(undefined, 'editor')).other).toBeUndefined();
    expect(toMemberRow(user('viewer', 'editor'))).toMatchObject({ role: 'editor', source: 'Space role', other: 'Global role: Viewer' });
    expect(toMemberRow(user('developer', 'editor'))).toMatchObject({
      role: 'developer',
      source: 'Global role',
      other: 'Space role: Editor, no effect',
    });
    expect(toMemberRow(user('developer'))).toMatchObject({ role: 'developer', source: 'Global role', canEdit: true });
  });

  it('offers no change where no role is higher', () => {
    expect(toMemberRow(user('admin')).canEdit).toBe(false);
    expect(toMemberRow(user('space_admin')).canEdit).toBe(false);
  });
});

const TO_TOKENS = { action: { type: 'route', label: 'Access Tokens', link: '/features/spaces/space-1/settings/tokens' } };

describe('MembersComponent', () => {
  function setup(users: User[] = [], failLoad = false) {
    const findAll = vi
      .fn()
      .mockReturnValue(failLoad ? throwError(() => new Error('boom')) : of({ items: users, page: 0, size: 20, total: users.length }));
    const remove = vi.fn().mockReturnValue(of(undefined));
    const success = vi.fn();
    const error = vi.fn();
    const open = vi.fn();
    const reminder$ = of({ title: 'T', text: 'x' });
    const findReminder = vi.fn().mockReturnValue(reminder$);
    TestBed.overrideComponent(MembersComponent, { set: { template: '<table llTableSort></table><ll-paginator [length]="0" />' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: SpaceMemberService, useValue: { findAll, remove } },
        { provide: MemberTokenReminderService, useValue: { find: findReminder } },
        { provide: NotificationService, useValue: { success, error } },
        { provide: HlmDialogService, useValue: { open } },
        {
          provide: SpaceStore,
          useValue: { selectedSpaceId: signal('space-1'), spaces: signal([{ id: 'space-1', name: 'Shop', role: 'space_admin' }]) },
        },
        { provide: UserStore, useValue: { id: signal('me') } },
      ],
    });
    const fixture = TestBed.createComponent(MembersComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, findAll, remove, success, error, open, findReminder, reminder$ };
  }

  it('lists the members of the selected space', () => {
    const { component, findAll } = setup([user('viewer', 'editor')]);

    expect(findAll).toHaveBeenCalledWith('space-1', component.list.params());
    expect(component.dataSource.filteredData().map(it => it.role)).toEqual(['editor']);
    expect(component.total()).toBe(1);
    expect(component.isLoading()).toBe(false);
  });

  it('searches and sorts on the server', () => {
    const { component, findAll } = setup();

    component.onFilterChange({ search: ' mia ' });
    component.onSortChange({ active: 'name', direction: 'desc' });
    TestBed.tick();

    expect(findAll).toHaveBeenLastCalledWith('space-1', component.list.params());
    expect(component.list.params().toString()).toContain('sort=name&direction=desc&search=mia');
  });

  it('tells a failed load and stops loading', () => {
    const { component, error } = setup([], true);

    expect(error).toHaveBeenCalledWith('Members can not be loaded.');
    expect(component.isLoading()).toBe(false);
  });

  it('openAddDialog() tells the space, and success only once the dialog has saved', () => {
    const { component, open, success } = setup();
    open.mockReturnValue({ closed$: of(undefined) });
    component.openAddDialog();
    expect(open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ context: { spaceId: 'space-1' } }));
    expect(success).not.toHaveBeenCalled();

    open.mockReturnValue({ closed$: of({ tokensToCheck: false }) });
    component.openAddDialog();
    expect(success).toHaveBeenCalledWith('Member has been added.', undefined);
  });

  it('openEditDialog() passes both roles', () => {
    const { component, open, success } = setup();
    open.mockReturnValue({ closed$: of({ tokensToCheck: false }) });

    component.openEditDialog(toMemberRow(user('viewer', 'editor', { displayName: 'Mia' })));

    expect(open).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        context: {
          spaceId: 'space-1',
          member: { userId: 'u1', email: 'member@example.com', displayName: 'Mia', own: false, globalRole: 'viewer', spaceRole: 'editor' },
        },
      }),
    );
    expect(success).toHaveBeenCalledWith('Member has been updated.', undefined);
  });

  it('openEditDialog() leads to the tokens when the member was a Space Admin; not for oneself, who can not open them any more', () => {
    const { component, open, success } = setup();
    open.mockReturnValue({ closed$: of({ tokensToCheck: true }) });

    component.openEditDialog(toMemberRow(user(undefined, 'space_admin')));
    expect(success).toHaveBeenLastCalledWith('Member has been updated.', TO_TOKENS);

    component.openEditDialog(toMemberRow(user(undefined, 'space_admin', { id: 'me' })));
    expect(success).toHaveBeenLastCalledWith('Member has been updated.', undefined);
  });

  describe('openRemoveDialog()', () => {
    const asked = (member: User) => {
      const { component, open } = setup();
      open.mockReturnValue({ closed$: of(undefined) });
      component.openRemoveDialog(toMemberRow(member));
      return open.mock.calls[0]![1].context.content as string;
    };

    it('says what the user is left with', () => {
      expect(asked(user(undefined, 'editor'))).toBe("Remove 'member@example.com' from 'Shop'? They can no longer open this space.");
      TestBed.resetTestingModule();
      expect(asked(user('viewer', 'editor'))).toBe(
        "Remove the space role of 'member@example.com' in 'Shop'? The global role stays: they are Viewer in this space from now on.",
      );
      TestBed.resetTestingModule();
      expect(asked(user(undefined, 'space_admin', { id: 'me' }))).toContain('You can no longer open this space');
    });

    it('removes once confirmed', () => {
      const { component, open, remove, success } = setup();
      open.mockReturnValue({ closed$: of(undefined) });
      component.openRemoveDialog(toMemberRow(user(undefined, 'editor')));
      expect(remove).not.toHaveBeenCalled();

      open.mockReturnValue({ closed$: of(true) });
      component.openRemoveDialog(toMemberRow(user(undefined, 'editor')));
      expect(remove).toHaveBeenCalledWith('space-1', 'u1');
      expect(success).toHaveBeenCalledWith("The space role of 'member@example.com' has been removed.", undefined);
    });

    it('reminds of the tokens of a Space Admin, and leads to them afterwards', () => {
      const { component, open, success, findReminder, reminder$ } = setup();
      open.mockReturnValue({ closed$: of(true) });

      component.openRemoveDialog(toMemberRow(user('viewer', 'space_admin', { displayName: 'Mia' })));

      expect(findReminder).toHaveBeenCalledWith('space-1', expect.objectContaining({ id: 'u1', displayName: 'Mia', own: false }));
      expect(open.mock.calls[0]![1].context.tokenReminder).toBe(reminder$);
      expect(success).toHaveBeenCalledWith(expect.any(String), TO_TOKENS);
    });

    it('does not remind for a lower role, nor where the global role still opens the tokens', () => {
      const { component, open, findReminder } = setup();
      open.mockReturnValue({ closed$: of(undefined) });

      component.openRemoveDialog(toMemberRow(user(undefined, 'developer')));
      component.openRemoveDialog(toMemberRow(user('space_admin', 'space_admin')));

      expect(findReminder).not.toHaveBeenCalled();
      expect(open.mock.calls.map(it => 'tokenReminder' in it[1].context)).toEqual([false, false]);
    });

    it('notifies a failure', () => {
      const { component, open, remove, error } = setup();
      remove.mockReturnValue(throwError(() => new Error('boom')));
      open.mockReturnValue({ closed$: of(true) });

      component.openRemoveDialog(toMemberRow(user(undefined, 'editor')));

      expect(error).toHaveBeenCalledWith("The space role of 'member@example.com' can not be removed.");
    });
  });
});
