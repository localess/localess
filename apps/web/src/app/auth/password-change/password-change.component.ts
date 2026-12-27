import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { AuthApiService } from '@core/services/auth-api.service';
import { UserStore } from '@core/stores/user.store';
import { PASSWORD_MIN_LENGTH } from '@localess/shared';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';

const sameAsNewPassword = (control: AbstractControl): ValidationErrors | null =>
  control.parent && control.value !== control.parent.get('newPassword')?.value ? { mismatch: true } : null;

/**
 * `/auth/password`: the first sign-in with a password someone else chose (generated on first boot,
 * LOCALESS_ADMIN_PASSWORD, Add User). The server refuses everything else until it is replaced.
 */
@Component({
  selector: 'll-password-change',
  templateUrl: './password-change.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, HlmButtonImports, HlmFieldImports, HlmInputImports],
})
export class PasswordChangeComponent {
  private readonly authApi = inject(AuthApiService);
  private readonly fb = inject(FormBuilder);
  readonly fe = inject(FormErrorHandlerService);
  readonly userStore = inject(UserStore);

  readonly pending = signal(false);
  readonly error = signal<string | undefined>(undefined);

  form = this.fb.group({
    currentPassword: this.fb.control('', [Validators.required]),
    newPassword: this.fb.control('', [Validators.required, Validators.minLength(PASSWORD_MIN_LENGTH)]),
    confirm: this.fb.control('', [Validators.required, sameAsNewPassword]),
  });

  constructor() {
    // The repeat is checked again when the new password changes after it.
    this.form.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.form.controls.confirm.updateValueAndValidity({ emitEvent: false }));
  }

  submit(): void {
    const { currentPassword, newPassword } = this.form.value;
    if (!this.form.valid || !currentPassword || !newPassword) return;
    if (currentPassword === newPassword) {
      this.error.set('Choose a password different from the current one.');
      return;
    }
    this.pending.set(true);
    this.error.set(undefined);
    this.authApi.changePassword(currentPassword, newPassword).subscribe({
      // A full load, so every store starts from the session that may now use the app.
      next: () => this.redirect('/features'),
      error: (error: unknown) => {
        this.pending.set(false);
        this.error.set(
          error instanceof HttpErrorResponse && error.status === 403
            ? 'The current password is incorrect.'
            : error instanceof HttpErrorResponse && error.status === 400
              ? 'Choose a password different from the current one.'
              : 'The password could not be changed. Please try again.',
        );
      },
    });
  }

  signOut(): void {
    this.authApi.logout().subscribe({
      next: () => this.redirect('/auth/login'),
      error: () => this.redirect('/auth/login'),
    });
  }

  /** Full-page navigation. Separate for tests. */
  redirect(url: string): void {
    window.location.assign(url);
  }
}
