import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { PASSWORD_MIN_LENGTH } from '@localess/shared';
import { CommonValidator } from '@shared/validators/common.validator';
import { UserValidator } from '@shared/validators/user.validator';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';

import { UserAccessComponent } from '../user-access/user-access.component';
import { toUserAccess, userAccessForm } from '../user-access/user-access.model';
import { UserAddDialogResult } from './user-add-dialog.model';

@Component({
  selector: 'll-user-add-dialog',
  templateUrl: './user-add-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid gap-4' },
  imports: [
    HlmDialogImports,
    ReactiveFormsModule,
    HlmButtonImports,
    HlmCheckboxImports,
    HlmFieldImports,
    HlmInputImports,
    HlmInputGroupImports,
    HlmSeparatorImports,
    UserAccessComponent,
  ],
})
export class UserAddDialogComponent {
  private readonly fb = inject(FormBuilder).nonNullable;
  readonly fe = inject(FormErrorHandlerService);
  protected readonly displayNameMaxLength = UserValidator.DISPLAY_NAME_MAX_LENGTH;
  private readonly dialogRef = inject<BrnDialogRef<UserAddDialogResult>>(BrnDialogRef);

  readonly form = this.fb.group({
    email: this.fb.control('', CommonValidator.EMAIL),
    // Optional: a password reset link can set it.
    password: this.fb.control('', Validators.minLength(PASSWORD_MIN_LENGTH)),
    passwordChangeRequired: true,
    displayName: this.fb.control('', UserValidator.DISPLAY_NAME),
    access: userAccessForm(),
  });

  settingsStore = inject(LocalSettingsStore);

  /** Whether a password is typed: only then is "Change password at first sign-in" asked. */
  protected get hasPassword(): boolean {
    return Boolean(this.form.controls['password'].value);
  }

  /** Without a password, neither it nor `passwordChangeRequired` is sent; without space roles, no `spaceMembers`. */
  save(): void {
    const { email, displayName, password, passwordChangeRequired } = this.form.getRawValue();
    const { role, spaceMembers } = toUserAccess(this.form.controls.access);
    this.dialogRef.close({
      email,
      displayName,
      ...(password ? { password, passwordChangeRequired } : {}),
      role,
      ...(spaceMembers.length ? { spaceMembers } : {}),
    });
  }
}
