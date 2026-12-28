import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TokenReminderComponent } from '@shared/components/token-reminder';
import { lostTokenAccess, userTokenReminder } from '@shared/models/token-reminder.model';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { map } from 'rxjs';

import { UserAccessComponent } from '../user-access/user-access.component';
import { toUserAccess, userAccessForm } from '../user-access/user-access.model';
import { UserDialogContext, UserDialogResult } from './user-dialog.model';

/** What an existing user may do: their global role and their space roles. */
@Component({
  selector: 'll-user-dialog',
  templateUrl: './user-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports, TokenReminderComponent, UserAccessComponent],
})
export class UserDialogComponent {
  private readonly dialogRef = inject<BrnDialogRef<UserDialogResult>>(BrnDialogRef);

  readonly context = injectBrnDialogContext<UserDialogContext>();
  readonly form = userAccessForm(this.context.role, this.context.spaceMembers);
  readonly userSpaces = (this.context.spaceMembers ?? []).flatMap(it => (it.space ? [{ id: it.space.id, name: it.space.name }] : []));

  private readonly access = toSignal(this.form.valueChanges.pipe(map(() => toUserAccess(this.form))), {
    initialValue: toUserAccess(this.form),
  });

  /** Said while the roles chosen take token access away. */
  protected readonly tokenReminder = computed(() => {
    const lost = lostTokenAccess(this.context, this.access());
    const { displayName, email } = this.context;
    return lost && userTokenReminder(displayName ?? email, lost, id => this.userSpaces.find(it => it.id === id)?.name ?? id);
  });

  /** The space roles as opened, to tell whether they changed. */
  private readonly opened = this.spaceRoles();

  save(): void {
    const { role, spaceMembers } = toUserAccess(this.form);
    this.dialogRef.close(this.spaceRoles() === this.opened ? { role } : { role, spaceMembers });
  }

  private spaceRoles(): string {
    return toUserAccess(this.form)
      .spaceMembers.map(it => `${it.spaceId} ${it.role}`)
      .sort()
      .join();
  }
}
