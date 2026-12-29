import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { UserRole } from '@localess/shared';
import { RoleLabelComponent } from '@shared/components/role-label';
import { NO_ROLE_OPTION, roleOption, USER_ROLE_OPTIONS } from '@shared/models/user-role.model';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSelectImports } from '@spartan-ng/helm/select';

/** The control's value for None. Not `null`: Spartan's select ignores Enter and Space on an item whose value is `null`. */
export const NO_ROLE = 'none';

/** What a global role control holds. */
export type GlobalRoleValue = UserRole | typeof NO_ROLE;

/** A role as the control holds it. */
export const toRoleValue = (role: UserRole | null | undefined): GlobalRoleValue => role ?? NO_ROLE;

/** The control's value as a role: `null` for None. */
export const fromRoleValue = (value: GlobalRoleValue): UserRole | null => (value === NO_ROLE ? null : value);

/**
 * A role picked from a list whose items say what each role lets the user do. `scope` decides what is offered: `global`
 * (Admin → Users) None and the five roles, `space` the four a user may have in one space. `control` holds a
 * `GlobalRoleValue`, or a `SpaceRole`. The label is the caller's, `for` the `buttonId`.
 */
@Component({
  selector: 'll-role-select',
  templateUrl: './role-select.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-2' },
  imports: [ReactiveFormsModule, HlmFieldImports, HlmSelectImports, RoleLabelComponent],
})
export class RoleSelectComponent<T extends GlobalRoleValue> {
  readonly control = input.required<FormControl<T>>();
  readonly scope = input.required<'global' | 'space'>();
  readonly buttonId = input.required<string>();
  /** Whether what the chosen role does stands below the list (not in a row of several). */
  readonly showDescription = input(true);

  protected readonly options = computed(() =>
    this.scope() === 'global'
      ? [{ id: NO_ROLE, role: null, ...NO_ROLE_OPTION }, ...USER_ROLE_OPTIONS.map(it => ({ ...it, role: it.id }))]
      : USER_ROLE_OPTIONS.filter(it => it.id !== 'admin').map(it => ({ ...it, role: it.id })),
  );

  protected get role(): UserRole | null {
    return fromRoleValue(this.control().value);
  }

  protected get description(): string {
    return roleOption(this.role).desc;
  }
}
