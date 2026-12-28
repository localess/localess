import { TestBed } from '@angular/core/testing';
import { SpaceTokenService } from '@core/services/space-token.service';
import { firstValueFrom, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { MemberTokenReminderService } from './member-token-reminder.service';

describe('MemberTokenReminderService', () => {
  function setup(findManagementOf: ReturnType<typeof vi.fn>) {
    TestBed.configureTestingModule({ providers: [{ provide: SpaceTokenService, useValue: { findManagementOf } }] });
    return TestBed.inject(MemberTokenReminderService);
  }

  it('names the management tokens the member created in the space', async () => {
    const find = vi.fn().mockReturnValue(of({ items: [{ id: 't1', name: 'CI', hint: 'mgt_…x' }], page: 0, size: 5, total: 1 }));

    const reminder = await firstValueFrom(setup(find).find('space-1', { id: 'u1', email: 'mia@example.com', displayName: 'Mia Berger' }));

    expect(find).toHaveBeenCalledWith('space-1', 'u1', 5);
    expect(reminder.text).toContain('Mia Berger created these management tokens');
    expect(reminder.tokens).toHaveLength(1);
  });

  it('reminds without them when they can not be read', async () => {
    const find = vi.fn().mockReturnValue(throwError(() => new Error('boom')));

    const reminder = await firstValueFrom(setup(find).find('space-1', { id: 'u1', email: 'mia@example.com' }));

    expect(reminder.text).toBe('mia@example.com could copy every public and preview token here, and may have management tokens.');
  });
});
