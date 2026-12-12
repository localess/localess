import { test as setup } from '@playwright/test';

import { LoginPage } from './pages/login.page';
import { PasswordChangePage } from './pages/password-change.page';
import { ADMIN, AUTH_STATE } from './support/env';

// The seeded admin's password came from LOCALESS_ADMIN_PASSWORD, so the first sign-in asks for a new one: the form
// replaces ADMIN.initialPassword with ADMIN.password, which every spec signs in with.
setup('sign in as the seeded admin, choosing a new password', async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto();
  const answered = page.waitForResponse(response => response.url().endsWith('/api/auth/login'));
  await login.signIn(ADMIN.email, ADMIN.initialPassword);
  if ((await answered).ok()) {
    const form = new PasswordChangePage(page);
    await form.expectShown();
    await form.change(ADMIN.initialPassword, ADMIN.password);
  } else {
    // A server this setup already ran against (E2E_BASE_URL): the password was changed then.
    await login.signIn(ADMIN.email, ADMIN.password);
  }
  await login.expectSignedIn();
  await page.context().storageState({ path: AUTH_STATE });
});
