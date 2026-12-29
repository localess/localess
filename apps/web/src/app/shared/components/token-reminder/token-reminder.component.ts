import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideInfo, lucideKeyRound } from '@ng-icons/lucide';
import { TokenReminder } from '@shared/models/token-reminder.model';
import { HlmIconImports } from '@spartan-ng/helm/icon';

/** Says that API tokens outlive someone's access, and which ones to check. */
@Component({
  selector: 'll-token-reminder',
  templateUrl: './token-reminder.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bg-muted/50 flex gap-2 rounded-lg border p-3 text-sm', role: 'note' },
  imports: [HlmIconImports],
  providers: [provideIcons({ lucideInfo, lucideKeyRound })],
})
export class TokenReminderComponent {
  readonly reminder = input.required<TokenReminder>();
}
