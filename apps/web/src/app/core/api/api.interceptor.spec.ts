import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AppUpdateService } from '@core/services/app-update.service';
import { UserStore } from '@core/stores/user.store';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';

import { apiInterceptor } from './api.interceptor';
import { SaveActivityService } from './save-activity.service';

describe('apiInterceptor', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  const signedOut = vi.fn();
  const navigate = vi.fn();
  const path = vi.fn(() => '/features/spaces');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiInterceptor])),
        provideHttpClientTesting(),
        { provide: UserStore, useValue: { signedOut } },
        { provide: Router, useValue: { navigate } },
        { provide: Location, useValue: { path } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
  });

  afterEach(() => {
    http.verify();
    vi.clearAllMocks();
  });

  it('marks API calls as XHR (the server CSRF rule), leaving other URLs alone', () => {
    void firstValueFrom(client.post('/api/app/spaces', {}));
    expect(http.expectOne('/api/app/spaces').request.headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    void firstValueFrom(client.get('https://api.github.com/repos/x'));
    expect(http.expectOne('https://api.github.com/repos/x').request.headers.has('X-Requested-With')).toBe(false);
  });

  it('has every answer of the API checked for an update of the app, errors too', () => {
    const check = vi.spyOn(TestBed.inject(AppUpdateService), 'check').mockImplementation(() => undefined);
    const headers = { 'X-Localess-Build-Time': '2026-12-28T10:00:00.000Z' };

    void firstValueFrom(client.get('/api/app/spaces'));
    http.expectOne('/api/app/spaces').flush([], { headers });
    client.get('/api/app/spaces/1').subscribe({ error: () => undefined });
    http.expectOne('/api/app/spaces/1').flush(null, { status: 404, statusText: 'Not Found', headers });
    void firstValueFrom(client.get('https://api.github.com/repos/x'));
    http.expectOne('https://api.github.com/repos/x').flush({}, { headers });

    expect(check.mock.calls.map(([it]) => it.get('X-Localess-Build-Time'))).toEqual(Array(2).fill('2026-12-28T10:00:00.000Z'));
  });

  it('counts writes to the API as saves, not reads', () => {
    const track = vi.spyOn(TestBed.inject(SaveActivityService), 'track');

    void firstValueFrom(client.get('/api/app/spaces'));
    http.expectOne('/api/app/spaces').flush([]);
    expect(track).not.toHaveBeenCalled();

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      void firstValueFrom(client.request(method, '/api/app/spaces/1'));
      http.expectOne('/api/app/spaces/1').flush({});
    }
    expect(track).toHaveBeenCalledTimes(4);

    void firstValueFrom(client.post('https://example.com/hook', {}));
    http.expectOne('https://example.com/hook').flush({});
    expect(track).toHaveBeenCalledTimes(4);
  });

  it('signs out and goes to the login page on a 401 from the app API', async () => {
    const call = firstValueFrom(client.get('/api/app/spaces'));
    http.expectOne('/api/app/spaces').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(call).rejects.toBeTruthy();
    expect(signedOut).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/auth/login']);
  });

  it('leaves 401s of the login endpoint to the login form', async () => {
    const call = firstValueFrom(client.post('/api/auth/login', {}));
    http.expectOne('/api/auth/login').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(call).rejects.toBeTruthy();
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("stays on a sign-in page (a reset link keeps its token) on the session check's 401", async () => {
    path.mockReturnValue('/auth/reset/confirm?token=abc');
    const call = firstValueFrom(client.get('/api/auth/me'));
    http.expectOne('/api/auth/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(call).rejects.toBeTruthy();
    expect(signedOut).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
