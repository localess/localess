import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { SpaceStore } from '@core/stores/space.store';
import { IdName, UserRole } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideInfo, lucidePlus, lucideShieldCheck, lucideTrash } from '@ng-icons/lucide';
import { fromRoleValue, RoleSelectComponent } from '@shared/components/role-select';
import { hasNoEffect, roleLabel } from '@shared/models/user-role.model';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { startWith } from 'rxjs';

import { SpacePickerComponent } from './space-picker.component';
import { SpaceRoleForm, spaceRoleForm, UserAccessForm } from './user-access.model';

/**
 * What a user may do, in both dialogs of Admin → Users: the global role, and below it the space roles, a row each. An
 * admin has no use for space roles: theirs are kept, not shown, and apply again once they are no admin any more.
 */
@Component({
  selector: 'll-user-access',
  templateUrl: './user-access.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [
    ReactiveFormsModule,
    HlmButtonImports,
    HlmFieldImports,
    HlmIconImports,
    HlmSeparatorImports,
    RoleSelectComponent,
    SpacePickerComponent,
  ],
  providers: [provideIcons({ lucideInfo, lucidePlus, lucideShieldCheck, lucideTrash })],
})
export class UserAccessComponent implements OnInit {
  private readonly spaceStore = inject(SpaceStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly form = input.required<UserAccessForm>();
  /** The spaces of the user's space roles: one that can't be opened now (a failed import) is not in the store's list. */
  readonly userSpaces = input<IdName[]>([]);

  /** Every space, by name: an admin's list holds them all. */
  protected readonly spaces = computed<IdName[]>(() => {
    const all = this.spaceStore.spaces();
    const known = new Set(all.map(it => it.id));
    return [...all, ...this.userSpaces().filter(it => !known.has(it.id))];
  });

  protected readonly globalRole = signal<UserRole | null>(null);

  ngOnInit(): void {
    this.form()
      .controls.role.valueChanges.pipe(startWith(this.form().controls.role.value), takeUntilDestroyed(this.destroyRef))
      .subscribe(role => {
        this.globalRole.set(fromRoleValue(role));
        // The rows are hidden for an admin: one without a space would keep Save disabled and not say why.
        if (role !== 'admin') return;
        for (const row of [...this.rows]) if (!row.value.spaceId) this.remove(row);
      });
  }

  protected get rows(): SpaceRoleForm[] {
    return this.form().controls.spaceMembers.controls;
  }

  protected get canAdd(): boolean {
    return this.rows.length < this.spaces().length;
  }

  protected add(): void {
    this.form().controls.spaceMembers.push(spaceRoleForm());
  }

  protected remove(row: SpaceRoleForm): void {
    this.form().controls.spaceMembers.removeAt(this.rows.indexOf(row));
  }

  /** What a row may name: the spaces no other row names. */
  protected spacesFor(row: SpaceRoleForm): IdName[] {
    const taken = new Set(this.rows.filter(it => it !== row).map(it => it.controls.spaceId.value));
    return this.spaces().filter(it => !taken.has(it.id));
  }

  /** Why the row's role gives nothing, if it doesn't. */
  protected noEffect(row: SpaceRoleForm): string | undefined {
    return hasNoEffect(row.controls.role.value, this.globalRole())
      ? `No effect: the global role ${roleLabel(this.globalRole())} already gives as much.`
      : undefined;
  }
}
