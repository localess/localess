import { TestBed } from '@angular/core/testing';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { vi } from 'vitest';

import { MeEmailDialogComponent } from './me-email-dialog.component';

describe('MeEmailDialogComponent', () => {
  function setup() {
    const close = vi.fn();
    TestBed.overrideComponent(MeEmailDialogComponent, { set: { template: '<div></div>' } });
    TestBed.configureTestingModule({ providers: [{ provide: BrnDialogRef, useValue: { close } }] });
    const fixture = TestBed.createComponent(MeEmailDialogComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, close };
  }

  it('starts with empty, invalid controls', () => {
    const { component } = setup();

    expect(component.form.value).toEqual({ currentPassword: '', newEmail: '' });
    expect(component.form.valid).toBe(false);
  });

  it('is invalid unless the email is one the server takes', () => {
    const { component } = setup();

    component.form.patchValue({ currentPassword: 'old-secret', newEmail: 'a@' });
    expect(component.form.valid).toBe(false);

    // No domain name: the server refuses it.
    component.form.controls['newEmail'].setValue('a@b');
    expect(component.form.valid).toBe(false);
  });

  it('always asks for the current password', () => {
    const { component } = setup();

    component.form.controls['newEmail'].setValue('a@b.com');

    expect(component.form.valid).toBe(false);
  });

  it('closes with the form value when saved', () => {
    const { component, close } = setup();

    component.form.patchValue({ currentPassword: 'old-secret', newEmail: 'a@b.com' });
    expect(component.form.valid).toBe(true);
    component.save();

    expect(close).toHaveBeenCalledWith({ currentPassword: 'old-secret', newEmail: 'a@b.com' });
  });
});
