import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { AppConfigService } from '@core/api/app-config.service';
import { FormErrorHandlerService } from '@core/error-handler/form-error-handler.service';
import { AuthApiService } from '@core/services/auth-api.service';
import { LocalSettingsStore } from '@core/stores/local-settings.store';
import { UserStore } from '@core/stores/user.store';
import { InstanceLabelComponent } from '@shared/components/instance-label';
import { CommonValidator } from '@shared/validators/common.validator';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';

@Component({
  selector: 'll-login',
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterModule, HlmButtonImports, HlmFieldImports, HlmInputImports, InstanceLabelComponent],
})
export class LoginComponent {
  private readonly authApi = inject(AuthApiService);
  private readonly fb = inject(FormBuilder);
  private readonly appConfig = inject(AppConfigService);
  readonly fe = inject(FormErrorHandlerService);
  readonly userStore = inject(UserStore);
  readonly settingsStore = inject(LocalSettingsStore);

  /** Why the last email and password sign-in failed: wrong credentials, or too many attempts (429). */
  authError = signal<string | undefined>(undefined);
  pending = signal(false);

  form = this.fb.group({
    email: this.fb.control<string>('', CommonValidator.EMAIL),
    password: this.fb.control<string>('', Validators.required),
  });

  readonly message = computed(() => this.appConfig.config().auth.loginMessage);
  /** The installation's label, so production and test are told apart before signing in. */
  readonly instanceLabel = computed(() => this.appConfig.config().instance);

  loginWithEmailAndPassword(): void {
    const { email, password } = this.form.value;
    if (!email || !password) return;
    this.pending.set(true);
    this.authError.set(undefined);
    this.authApi.login(email, password).subscribe({
      next: user => {
        this.userStore.signedIn(user);
        // A full load, so every store starts from the new session. A password someone else chose is replaced first.
        this.redirect(user.passwordChangeRequired ? '/auth/password' : '/features');
      },
      error: (error: unknown) => {
        this.pending.set(false);
        this.authError.set(
          error instanceof HttpErrorResponse && error.status === 429 ? tooManyAttempts(error) : 'User or password is wrong',
        );
      },
    });
  }

  /** Full-page navigation (sign-in reloads the app). Separate for tests. */
  redirect(url: string): void {
    window.location.assign(url);
  }
}

/**
 * A 429: too many attempts from this client (a minute) or for this email (up to 15 minutes); `Retry-After` says how
 * long, in seconds.
 */
function tooManyAttempts(error: HttpErrorResponse): string {
  const minutes = Math.ceil(Number(error.headers.get('Retry-After')) / 60) || 1;
  return `Too many sign-in attempts. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`;
}
