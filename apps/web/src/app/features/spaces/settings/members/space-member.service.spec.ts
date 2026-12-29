import { HttpParams, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ChangeEvent, ChangeEventsService } from '@core/api/change-events.service';
import { Page, User } from '@localess/shared';
import { firstValueFrom, Subject } from 'rxjs';
import { vi } from 'vitest';

import { SpaceMemberService } from './space-member.service';

describe('SpaceMemberService', () => {
  let http: HttpTestingController;
  let events: Subject<ChangeEvent>;
  const BASE = '/api/app/spaces/space-1/members';

  function setup() {
    events = new Subject<ChangeEvent>();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ChangeEventsService, useValue: { changes: () => events } }],
    });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(SpaceMemberService);
  }

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('findAll() reads one page, and again when a role in the space changes', async () => {
    vi.useFakeTimers();
    const service = setup();
    const results: Page<User>[] = [];
    const subscription = service.findAll('space-1', new HttpParams().set('page', 0).set('search', 'ali')).subscribe(it => results.push(it));
    const url = `${BASE}?page=0&search=ali`;
    http.expectOne({ method: 'GET', url }).flush({ items: [], page: 0, size: 20, total: 0 });

    events.next({ spaceId: 'space-1', entity: 'tokens', id: 't1', op: 'updated' });
    await vi.advanceTimersByTimeAsync(200);
    http.expectNone(url);

    events.next({ spaceId: 'space-1', entity: 'space_members', id: 'u1', op: 'created' });
    await vi.advanceTimersByTimeAsync(200);
    http.expectOne(url).flush({ items: [{ id: 'u1' } as User], page: 0, size: 20, total: 1 });
    expect(results.map(it => it.total)).toEqual([0, 1]);
    subscription.unsubscribe();
  });

  it('create() posts the email and the role', async () => {
    const service = setup();
    const done = firstValueFrom(service.create('space-1', { email: 'new@example.com', role: 'editor' }));
    const request = http.expectOne({ method: 'POST', url: BASE });
    expect(request.request.body).toEqual({ email: 'new@example.com', role: 'editor' });
    request.flush({ id: 'u1' });
    expect((await done).id).toBe('u1');
  });

  it('update() puts the role of the member', async () => {
    const service = setup();
    const done = firstValueFrom(service.update('space-1', 'u1', { role: 'viewer' }));
    const request = http.expectOne({ method: 'PUT', url: `${BASE}/u1` });
    expect(request.request.body).toEqual({ role: 'viewer' });
    request.flush({ id: 'u1' });
    await done;
  });

  it('remove() deletes the role of the member', async () => {
    const service = setup();
    const done = firstValueFrom(service.remove('space-1', 'u1'));
    http.expectOne({ method: 'DELETE', url: `${BASE}/u1` }).flush(null);
    await done;
  });
});
