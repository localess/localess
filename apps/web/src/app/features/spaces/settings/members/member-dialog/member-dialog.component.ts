import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { NotificationService } from '@core/services/notification.service';
import { SPACE_ROLES, SpaceRole, UserRole } from '@localess/shared';
import { provideIcons } from '@ng-icons/core';
import { lucideInfo } from '@ng-icons/lucide';
import { RoleSelectComponent } from '@shared/components/role-select';
import { hasNoEffect, roleLabel } from '@shared/models/user-role.model';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmIconImports } from '@spartan-ng/helm/icon';
import { HlmInputImports } from '@spartan-ng/helm/input';

import { SpaceMemberService } from '../space-member.service';
import { MemberDialogContext, MemberDialogResult } from './member-dialog.model';

/** The lowest space role that adds something to the global role; Editor without one. */
function roleAbove(globalRole: UserRole | undefined): SpaceRole {
  if (!globalRole) return 'editor';
  return [...SPACE_ROLES].reverse().find(it => !hasNoEffect(it, globalRole)) ?? 'space_admin';
}

/** Gives someone a role in the space: a user named by their whole email, or one of the list. */
@Component({
  selector: 'll-member-dialog',
  templateUrl: './member-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [HlmDialogImports, ReactiveFormsModule, HlmButtonImports, HlmFieldImports, HlmIconImports, HlmInputImports, RoleSelectComponent],
  providers: [provideIcons({ lucideInfo })],
})
export class MemberDialogComponent {
  private readonly dialogRef = inject<BrnDialogRef<MemberDialogResult>>(BrnDialogRef);
  private readonly spaceMemberService = inject(SpaceMemberService);
  private readonly notificationService = inject(NotificationService);
  readonly fe = inject(FormErrorHandlerService);

  private readonly context = injectBrnDialogContext<MemberDialogContext>();
  readonly member = this.context.member;

  readonly form = new FormGroup({
    email: new FormControl(this.member?.email ?? '', { nonNullable: true, validators: [Validators.required, Validators.email] }),
    role: new FormControl<SpaceRole>(this.member?.spaceRole ?? roleAbove(this.member?.globalRole), { nonNullable: true }),
  });

  readonly saving = signal(false);
  /** What the server said about the email, until it is changed. */
  readonly emailError = signal<string | undefined>(undefined);

  constructor() {
    this.form.controls.email.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.emailError.set(undefined));
  }

  /** What the global role gives here, for a user who has one. */
  protected get globalRoleHint(): string | undefined {
    const globalRole = this.member?.globalRole;
    if (!globalRole) return undefined;
    return hasNoEffect(this.form.controls.role.value, globalRole)
      ? `No effect: the global role ${roleLabel(globalRole)} already gives as much.`
      : `The global role gives ${roleLabel(globalRole)} here. The higher of the two applies.`;
  }

  save(): void {
    if (this.form.invalid || this.saving()) return;
    const { email, role } = this.form.getRawValue();
    const { spaceId } = this.context;
    this.saving.set(true);
    const request = this.member?.spaceRole
      ? this.spaceMemberService.update(spaceId, this.member.userId, { role })
      : this.spaceMemberService.create(spaceId, { email, role });
    request.subscribe({
      next: () => this.dialogRef.close(true),
      error: (error: unknown) => {
        this.saving.set(false);
        const reason = this.member ? undefined : emailRefusal(error);
        if (reason) this.emailError.set(reason);
        else this.notificationService.error(this.member ? 'Member can not be updated.' : 'Member can not be added.');
      },
    });
  }
}

/** The two answers that are about the email typed: nobody has it (404), or its user has a role in the space (409). */
function emailRefusal(error: unknown): string | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  // A space gone meanwhile is a 404 too.
  if (error.status === 404 && error.error?.message === 'No user has this email')
    return 'No user has this email. An admin can add them in Admin → Users.';
  if (error.status === 409) return 'This user already has a role in this space.';
  return undefined;
}
