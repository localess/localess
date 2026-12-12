import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UserStore } from '@core/stores/user.store';
import { vi } from 'vitest';

import { PasswordChangeComponent } from './password-change.component';

describe('PasswordChangeComponent', () => {
  let http: HttpTestingController;

  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: UserStore, useValue: { email: signal('admin@localess.local') } },
      ],
    });
    TestBed.overrideComponent(PasswordChangeComponent, { set: { template: '<div></div>' } });
    const fixture = TestBed.createComponent(PasswordChangeComponent);
    fixture.detectChanges();
    http = TestBed.inject(HttpTestingController);
    const component = fixture.componentInstance;
    const redirect = vi.spyOn(component, 'redirect').mockImplementation(() => undefined);
    return { component, redirect };
  }

  afterEach(() => http.verify());

  it('is valid once the new password is long enough and repeated', () => {
    const { component } = setup();
    component.form.setValue({ currentPassword: 'generated', newPassword: 'my-own', confirm: 'my-own-x' });
    expect(component.form.controls.confirm.hasError('mismatch')).toBe(true);
    component.form.controls.newPassword.setValue('my-own-x');
    // The repeat is checked again when the new password changes.
    expect(component.form.valid).toBe(true);
    component.form.controls.newPassword.setValue('short');
    expect(component.form.controls.newPassword.hasError('minlength')).toBe(true);
  });

  it('changes the password and reloads into the app', () => {
    const { component, redirect } = setup();
    component.form.setValue({ currentPassword: 'generated', newPassword: 'my-own-password', confirm: 'my-own-password' });
    component.submit();
    const request = http.expectOne({ method: 'PUT', url: '/api/app/me/password' });
    expect(request.request.body).toEqual({ currentPassword: 'generated', newPassword: 'my-own-password' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(redirect).toHaveBeenCalledWith('/features');
  });

  it('refuses the same password without asking the server', () => {
    const { component, redirect } = setup();
    component.form.setValue({ currentPassword: 'generated', newPassword: 'generated', confirm: 'generated' });
    component.submit();
    http.expectNone('/api/app/me/password');
    expect(component.error()).toBe('Choose a password different from the current one.');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('says so when the current password is wrong', () => {
    const { component, redirect } = setup();
    component.form.setValue({ currentPassword: 'wrong', newPassword: 'my-own-password', confirm: 'my-own-password' });
    component.submit();
    http.expectOne('/api/app/me/password').flush({ message: 'Current password is incorrect' }, { status: 403, statusText: 'Forbidden' });
    expect(component.error()).toBe('The current password is incorrect.');
    expect(component.pending()).toBe(false);
    expect(redirect).not.toHaveBeenCalled();
  });

  it('signs out to the login page', () => {
    const { component, redirect } = setup();
    component.signOut();
    http.expectOne({ method: 'POST', url: '/api/auth/logout' }).flush(null, { status: 204, statusText: 'No Content' });
    expect(redirect).toHaveBeenCalledWith('/auth/login');
  });
});
