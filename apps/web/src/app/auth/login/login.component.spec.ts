import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppConfigService, DEFAULT_APP_CONFIG } from '@core/api/app-config.service';
import type { PublicAppConfig } from '@localess/shared';
import { UserStore } from '@core/stores/user.store';
import { vi } from 'vitest';

import { LoginComponent } from './login.component';

describe('LoginComponent', () => {
  let http: HttpTestingController;

  function setup(config: Partial<PublicAppConfig['auth']> = {}, instance?: PublicAppConfig['instance']) {
    const signedIn = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AppConfigService,
          useValue: {
            config: signal({ ...DEFAULT_APP_CONFIG, auth: { ...DEFAULT_APP_CONFIG.auth, ...config }, ...(instance ? { instance } : {}) }),
          },
        },
        { provide: UserStore, useValue: { signedIn, isAuthenticated: signal(false), email: signal(undefined) } },
      ],
    });
    TestBed.overrideComponent(LoginComponent, { set: { template: '<div></div>' } });
    const fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
    http = TestBed.inject(HttpTestingController);
    const component = fixture.componentInstance;
    const redirect = vi.spyOn(component, 'redirect').mockImplementation(() => undefined);
    return { component, signedIn, redirect };
  }

  afterEach(() => http.verify());

  it('shows the message the server reports', () => {
    const { component } = setup({ loginMessage: 'Maintenance tonight' });
    expect(component.message()).toBe('Maintenance tonight');
  });

  it('has no instance label unless the installation has one', () => {
    expect(setup().component.instanceLabel()).toBeUndefined();
  });

  it('reads the instance label from the runtime config', () => {
    const { component } = setup({}, { name: 'Test', color: 'destructive' });
    expect(component.instanceLabel()).toEqual({ name: 'Test', color: 'destructive' });
  });

  it('form is invalid when empty; valid with an email address and a password of any length', () => {
    const { component } = setup();
    expect(component.form.invalid).toBe(true);
    component.form.setValue({ email: 'ab', password: 'c' });
    expect(component.form.controls.email.hasError('email')).toBe(true);
    component.form.setValue({ email: 'ab@example.com', password: 'c' });
    expect(component.form.valid).toBe(true);
  });

  it('signs in with email and password, stores the user and reloads into the app', () => {
    const { component, signedIn, redirect } = setup();
    component.form.setValue({ email: 'me@example.com', password: 'secret' });
    component.loginWithEmailAndPassword();
    const request = http.expectOne({ method: 'POST', url: '/api/auth/login' });
    expect(request.request.body).toEqual({ email: 'me@example.com', password: 'secret' });
    request.flush({ user: { id: 'u1', email: 'me@example.com', hasPassword: true } });
    expect(signedIn).toHaveBeenCalledWith({ id: 'u1', email: 'me@example.com', hasPassword: true });
    expect(redirect).toHaveBeenCalledWith('/features');
  });

  it('sends a user whose password someone else chose to choose their own first', () => {
    const { component, redirect } = setup();
    component.form.setValue({ email: 'admin@localess.local', password: 'generated' });
    component.loginWithEmailAndPassword();
    http.expectOne('/api/auth/login').flush({ user: { id: 'u1', email: 'admin@localess.local', passwordChangeRequired: true } });
    expect(redirect).toHaveBeenCalledWith('/auth/password');
  });

  it('shows an error when the credentials are wrong', () => {
    const { component, signedIn, redirect } = setup();
    component.form.setValue({ email: 'me@example.com', password: 'nope' });
    component.loginWithEmailAndPassword();
    http.expectOne('/api/auth/login').flush({ message: 'Invalid email or password' }, { status: 401, statusText: 'Unauthorized' });
    expect(component.authError()).toBe('User or password is wrong');
    expect(component.pending()).toBe(false);
    expect(signedIn).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('says so when sign-in is rate limited (429), instead of blaming the password', () => {
    const { component, signedIn } = setup();
    component.form.setValue({ email: 'me@example.com', password: 'right-password' });
    component.loginWithEmailAndPassword();
    http.expectOne('/api/auth/login').flush({ message: 'Rate limit exceeded' }, { status: 429, statusText: 'Too Many Requests' });
    expect(component.authError()).toBe('Too many sign-in attempts. Try again in a minute.');
    expect(component.pending()).toBe(false);
    expect(signedIn).not.toHaveBeenCalled();
  });

  it('says how long when the email is limited for longer (Retry-After)', () => {
    const { component } = setup();
    component.form.setValue({ email: 'me@example.com', password: 'right-password' });
    component.loginWithEmailAndPassword();
    http
      .expectOne('/api/auth/login')
      .flush({ message: 'Rate limit exceeded' }, { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '840' } });
    expect(component.authError()).toBe('Too many sign-in attempts. Try again in 14 minutes.');
  });

  it('does nothing when the form is empty', () => {
    const { component } = setup();
    component.loginWithEmailAndPassword();
    http.expectNone('/api/auth/login');
  });
});
