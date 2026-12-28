import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';

import { UserAccessComponent } from '../user-access/user-access.component';
import { toUserAccess, userAccessForm } from '../user-access/user-access.model';
import { UserDialogContext, UserDialogResult } from './user-dialog.model';

/** What an existing user may do: their global role and their space roles. */
@Component({
  selector: 'll-user-dialog',
  templateUrl: './user-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, HlmButtonImports, UserAccessComponent],
})
export class UserDialogComponent {
  private readonly dialogRef = inject<BrnDialogRef<UserDialogResult>>(BrnDialogRef);

  readonly context = injectBrnDialogContext<UserDialogContext>();
  readonly form = userAccessForm(this.context.role, this.context.spaceMembers);
  readonly userSpaces = (this.context.spaceMembers ?? []).flatMap(it => (it.space ? [{ id: it.space.id, name: it.space.name }] : []));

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
