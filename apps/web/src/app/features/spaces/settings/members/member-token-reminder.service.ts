import { inject, Injectable } from '@angular/core';
import { SpaceTokenService } from '@core/services/space-token.service';
import { REMINDER_TOKENS, spaceTokenReminder, TokenReminder } from '@shared/models/token-reminder.model';
import { catchError, map, Observable, of } from 'rxjs';

/** What to say when a member stops being a Space Admin of the space, with the management tokens they created there. */
@Injectable({ providedIn: 'root' })
export class MemberTokenReminderService {
  private readonly spaceTokenService = inject(SpaceTokenService);

  /** Answers without the tokens when they can't be read: the reminder matters more than the list. */
  find(
    spaceId: string,
    { id, email, displayName, own = false }: { id: string; email: string; displayName?: string; own?: boolean },
  ): Observable<TokenReminder> {
    return this.spaceTokenService.findManagementOf(spaceId, id, REMINDER_TOKENS).pipe(
      catchError(() => of(undefined)),
      map(created => spaceTokenReminder({ name: displayName ?? email, own }, created)),
    );
  }
}
