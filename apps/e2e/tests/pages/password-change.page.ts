import { expect, type Page } from '@playwright/test';

/** `/auth/password`: the first sign-in with a password someone else chose (generated, LOCALESS_ADMIN_PASSWORD, Add User). */
export class PasswordChangePage {
  constructor(private readonly page: Page) {}

  async expectShown(): Promise<void> {
    await expect(this.page).toHaveURL(/\/auth\/password$/);
    await expect(this.page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  }

  /** Fills the form and submits it; the caller checks where it leads (the app, or an error). */
  async change(currentPassword: string, newPassword: string, repeat = newPassword): Promise<void> {
    await this.page.getByLabel('Current password').fill(currentPassword);
    await this.page.getByLabel('New password', { exact: true }).fill(newPassword);
    await this.page.getByLabel('Repeat new password').fill(repeat);
    await this.page.getByRole('button', { name: 'Change password' }).click();
  }

  error() {
    return this.page.getByRole('alert');
  }

  async signOut(): Promise<void> {
    await this.page.getByRole('button', { name: 'Sign out' }).click();
  }
}
