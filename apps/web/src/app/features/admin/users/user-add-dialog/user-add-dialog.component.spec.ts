import { TestBed } from '@angular/core/testing';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { spaceRoleForm } from '../user-access/user-access.model';
import { UserAddDialogComponent } from './user-add-dialog.component';

describe('UserAddDialogComponent', () => {
  function setup() {
    const close = vi.fn();
    TestBed.overrideComponent(UserAddDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({ providers: [{ provide: BrnDialogRef, useValue: { close } }] });
    const fixture = TestBed.createComponent(UserAddDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  it('starts with an invalid, empty form without a role', () => {
    const { component } = setup();

    expect(component.form.invalid).toBe(true);
    expect(component.form.getRawValue()).toEqual({
      email: '',
      password: '',
      passwordChangeRequired: true,
      displayName: '',
      access: { role: 'none', spaceMembers: [] },
    });
  });

  it('is valid with an email alone: the password is optional (a reset link sets it)', () => {
    const { component } = setup();

    component.form.patchValue({ email: 'user@example.com' });

    expect(component.form.valid).toBe(true);
  });

  it('sends no password and no passwordChangeRequired when the password is empty', () => {
    const { component, close } = setup();
    component.form.patchValue({ email: 'no-password@example.com', access: { role: 'viewer' } });

    component.save();

    expect(close).toHaveBeenCalledWith({ email: 'no-password@example.com', displayName: '', role: 'viewer' });
  });

  it('is valid once email and password meet their requirements', () => {
    const { component } = setup();

    component.form.patchValue({ email: 'user@example.com', password: 'secret123' });

    expect(component.form.valid).toBe(true);
  });

  it('rejects an invalid email', () => {
    const { component } = setup();

    component.form.controls['email'].setValue('not-an-email');

    expect(component.form.controls['email'].valid).toBe(false);
  });

  it('rejects a password shorter than the minimum length', () => {
    const { component } = setup();

    component.form.controls['password'].setValue('12345');

    expect(component.form.controls['password'].valid).toBe(false);
  });

  it('closes with the form value, the role included, when saved', () => {
    const { component, close } = setup();
    component.form.patchValue({ email: 'new@example.com', password: 'secret123', access: { role: 'editor' } });

    component.save();

    expect(close).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'new@example.com', password: 'secret123', passwordChangeRequired: true, role: 'editor' }),
    );
  });

  it('answers None as null', () => {
    const { component, close } = setup();
    component.form.patchValue({ email: 'new@example.com', password: 'secret123' });

    component.save();

    expect(close).toHaveBeenCalledWith(expect.objectContaining({ role: null }));
  });

  it('sends the space roles when there are some', () => {
    const { component, close } = setup();
    component.form.patchValue({ email: 'new@example.com' });
    component.form.controls.access.controls.spaceMembers.push(spaceRoleForm('shop', 'developer'));

    component.save();

    expect(close).toHaveBeenCalledWith(expect.objectContaining({ role: null, spaceMembers: [{ spaceId: 'shop', role: 'developer' }] }));
  });
});
