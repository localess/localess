import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { UserRole } from '@localess/shared';
import { BrnDialogRef } from '@spartan-ng/brain/dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';

import { NO_ROLE, UserRoleChoiceComponent } from '../user-role-choice/user-role-choice.component';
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
    UserRoleChoiceComponent,
  ],
})
export class UserAddDialogComponent {
  private readonly fb = inject(FormBuilder);
  readonly fe = inject(FormErrorHandlerService);
  private readonly dialogRef = inject<BrnDialogRef<UserAddDialogResult>>(BrnDialogRef);

  form: FormGroup = this.fb.group({
    email: this.fb.control('', [Validators.required, Validators.minLength(2), Validators.email]),
    // Optional: someone who signs in with Google or Microsoft needs none.
    password: this.fb.control('', [Validators.minLength(6)]),
    passwordChangeRequired: this.fb.control(true, { nonNullable: true }),
    displayName: this.fb.control('', [Validators.minLength(2)]),
    role: this.fb.control<string>(NO_ROLE, { nonNullable: true }),
  });

  settingsStore = inject(LocalSettingsStore);

  protected readonly roleControl = this.form.controls['role'] as FormControl<string>;

  /** Whether a password is typed: only then is "Change password at first sign-in" asked. */
  protected get hasPassword(): boolean {
    return Boolean(this.form.controls['password'].value);
  }

  /** None (`NO_ROLE`) is answered as `null`; without a password, neither it nor `passwordChangeRequired` is sent. */
  save(): void {
    const { role, password, passwordChangeRequired, ...rest } = this.form.value as Required<Omit<UserAddDialogResult, 'role'>> & {
      role: string;
    };
    this.dialogRef.close({
      ...rest,
      ...(password ? { password, passwordChangeRequired } : {}),
      role: (role || null) as UserRole | null,
    });
  }
}
