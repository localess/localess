import { DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Space, SpaceMember } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { UserDialogComponent } from './user-dialog.component';
import { UserDialogContext } from './user-dialog.model';

const SHOP = { spaceId: 'shop', role: 'editor', space: { id: 'shop', name: 'Shop' } as Space } as SpaceMember;

describe('UserDialogComponent', () => {
  function setup(context: Partial<UserDialogContext>) {
    const close = vi.fn();
    TestBed.overrideComponent(UserDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({
      providers: [
        { provide: DIALOG_DATA, useValue: { email: 'user@example.com', ...context } },
        { provide: BrnDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(UserDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  it('starts with the roles of the user, None without a global one', () => {
    expect(setup({}).component.form.getRawValue()).toEqual({ role: 'none', spaceMembers: [] });
    TestBed.resetTestingModule();
    const { component } = setup({ role: 'viewer', spaceMembers: [SHOP] });
    expect(component.form.getRawValue()).toEqual({ role: 'viewer', spaceMembers: [{ spaceId: 'shop', role: 'editor' }] });
    expect(component.userSpaces).toEqual([{ id: 'shop', name: 'Shop' }]);
  });

  it('closes with the global role alone while the space roles are as opened, None as null', () => {
    const { component, close } = setup({ role: 'admin', spaceMembers: [SHOP] });

    component.save();
    expect(close).toHaveBeenLastCalledWith({ role: 'admin' });

    component.form.controls.role.setValue('none');
    component.save();
    expect(close).toHaveBeenLastCalledWith({ role: null });
  });

  it('closes with the whole list once a space role changed or went', () => {
    const { component, close } = setup({ role: 'viewer', spaceMembers: [SHOP] });

    component.form.controls.spaceMembers.at(0).controls.role.setValue('developer');
    component.save();
    expect(close).toHaveBeenLastCalledWith({ role: 'viewer', spaceMembers: [{ spaceId: 'shop', role: 'developer' }] });

    component.form.controls.spaceMembers.clear();
    component.save();
    expect(close).toHaveBeenLastCalledWith({ role: 'viewer', spaceMembers: [] });
  });

  it('reminds of the tokens of the spaces the user stops managing, while the roles chosen say so', () => {
    const { component } = setup({ displayName: 'Mia Berger', role: 'viewer', spaceMembers: [{ ...SHOP, role: 'space_admin' }] });
    const text = () => component['tokenReminder']()?.text;
    expect(text()).toBeUndefined();

    component.form.controls.spaceMembers.at(0).controls.role.setValue('editor');
    expect(text()).toContain('Mia Berger could copy the tokens of Shop and may still have some.');

    component.form.controls.role.setValue('space_admin');
    expect(text()).toBeUndefined();
  });
});
