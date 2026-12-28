import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { UserRole } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideCodeXml, lucideEye, lucidePenLine, lucideShieldCheck, lucideUserCog, lucideUserX } from '@ng-icons/lucide';
import { roleOption } from '@shared/models/user-role.model';
import { HlmIconImports } from '@spartan-ng/helm/icon';

/** A role's icon and label ("Space Admin"), `None` without a role. */
@Component({
  selector: 'll-role-label',
  template: `
    <ng-icon hlm size="sm" [name]="option().icon" aria-hidden="true" />
    {{ option().label }}
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex items-center gap-2 align-middle whitespace-nowrap' },
  imports: [HlmIconImports],
  providers: [provideIcons({ lucideCodeXml, lucideEye, lucidePenLine, lucideShieldCheck, lucideUserCog, lucideUserX })],
})
export class RoleLabelComponent {
  readonly role = input.required<UserRole | null | undefined>();

  protected readonly option = computed(() => roleOption(this.role()));
}
