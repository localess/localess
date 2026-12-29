import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ChangeEventsService } from '@core/api/change-events.service';
import { liveQueryWith } from '@core/api/live-query';
import { Page, SpaceMemberCreate, SpaceMemberUpdate, User } from '@localess/shared';
import { Observable } from 'rxjs';

/**
 * Who may open a space (`/api/app/spaces/:spaceId/members`, the server's `SpaceMemberController`), for Space Settings →
 * Members. Accounts and global roles are Admin → Users (`UserService`).
 */
@Injectable({ providedIn: 'root' })
export class SpaceMemberService {
  private readonly http = inject(HttpClient);
  private readonly events = inject(ChangeEventsService);

  private base(spaceId: string): string {
    return `/api/app/spaces/${spaceId}/members`;
  }

  /**
   * One page (`params`: a `PagedList`'s query) of the users with a global role or one in this space, each with only this
   * space's in `spaceMembers`; again whenever a role in this space changes, or goes with a deleted user (a global role that changes or goes is not heard here).
   */
  findAll(spaceId: string, params: HttpParams): Observable<Page<User>> {
    return liveQueryWith(this.events, { spaceId, entities: ['space_members'] }, () =>
      this.http.get<Page<User>>(this.base(spaceId), { params }),
    );
  }

  /** Gives the user with exactly this email a role: 404 when there is none, 409 when they have a role in the space. */
  create(spaceId: string, model: SpaceMemberCreate): Observable<User> {
    return this.http.post<User>(this.base(spaceId), model satisfies SpaceMemberCreate);
  }

  update(spaceId: string, userId: string, model: SpaceMemberUpdate): Observable<User> {
    return this.http.put<User>(`${this.base(spaceId)}/${userId}`, model satisfies SpaceMemberUpdate);
  }

  /** Takes the role in this space away; a global role stays. */
  remove(spaceId: string, userId: string): Observable<void> {
    return this.http.delete<void>(`${this.base(spaceId)}/${userId}`);
  }
}
