import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ChangeEventsService } from '@core/api/change-events.service';
import { liveQueryWith } from '@core/api/live-query';
import { Page, SpaceTokenCreate, SpaceTokenUpdate, TemporaryToken, Token, TokenType } from '@localess/shared';
import { TokenForm } from '@shared/models/token.model';
import { map, Observable } from 'rxjs';

/** API tokens of a space (`/api/app/spaces/:spaceId/tokens`); the page is live, newest first unless sorted otherwise. */
@Injectable({ providedIn: 'root' })
export class SpaceTokenService {
  private readonly http = inject(HttpClient);
  private readonly events = inject(ChangeEventsService);

  private base(spaceId: string): string {
    return `/api/app/spaces/${spaceId}/tokens`;
  }

  /**
   * One page: `page`, `size`, `sort`, `direction` (a `PagedList`'s params), `type`, `search` (the name or the hint). Read again
   * when a role in the space changes too: each token says whether its creator still manages the space.
   */
  findAll(spaceId: string, params: HttpParams): Observable<Page<Token>> {
    return liveQueryWith(this.events, { spaceId, entities: ['tokens', 'space_members'] }, () =>
      this.http.get<Page<Token>>(this.base(spaceId), { params }),
    );
  }

  /** The newest management tokens a user created or last regenerated here: the ones whose values they were shown. */
  findManagementOf(spaceId: string, userId: string, size: number): Observable<Page<Token>> {
    return this.http.get<Page<Token>>(this.base(spaceId), { params: { createdById: userId, type: TokenType.MANAGEMENT, size } });
  }

  /** The user's token for a link the app opens on the CDN API (drafts and published); works for at least 15 minutes more. Asked each time: the server says when a new one is due. */
  temporaryToken(spaceId: string): Observable<string> {
    return this.http.post<TemporaryToken>(`/api/app/spaces/${spaceId}/temporary-tokens`, {}).pipe(map(it => it.token));
  }

  /** Resolves to the new token, value included (the only time a management token's value is returned). */
  create(spaceId: string, model: TokenForm): Observable<Token> {
    return this.http.post<Token>(this.base(spaceId), {
      name: model.name,
      type: model.type,
      cacheTtl: model.cacheTtl ?? null,
    } satisfies SpaceTokenCreate);
  }

  /** The name and cache TTL; the type never changes. */
  update(spaceId: string, id: string, model: Omit<TokenForm, 'type'>): Observable<void> {
    return this.http.put<void>(`${this.base(spaceId)}/${id}`, {
      name: model.name,
      cacheTtl: model.cacheTtl ?? null,
    } satisfies SpaceTokenUpdate);
  }

  /** Same token under a new value; resolves to the new token, value included. */
  regenerate(spaceId: string, token: Token): Observable<Token> {
    return this.http.post<Token>(`${this.base(spaceId)}/${token.id}/regenerate`, {});
  }

  remove(spaceId: string, id: string): Observable<void> {
    return this.http.delete<void>(`${this.base(spaceId)}/${id}`);
  }
}
