import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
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
    HlmSeparatorImports,
    UserAccessComponent,
  ],
})
export class UserAddDialogComponent {
  private readonly fb = inject(FormBuilder).nonNullable;
  readonly fe = inject(FormErrorHandlerService);
  private readonly dialogRef = inject<BrnDialogRef<UserAddDialogResult>>(BrnDialogRef);

  readonly form = this.fb.group({
    email: this.fb.control('', [Validators.required, Validators.minLength(2), Validators.email]),
    // Optional: a password reset link can set it.
    password: this.fb.control('', [Validators.minLength(6)]),
    passwordChangeRequired: true,
    displayName: this.fb.control('', [Validators.minLength(2)]),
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
