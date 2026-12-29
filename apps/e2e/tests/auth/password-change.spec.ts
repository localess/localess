import { LoginPage } from '../pages/login.page';
import { PasswordChangePage } from '../pages/password-change.page';
import { expect, test } from '../support/fixtures';

// Starts signed out.
test.use({ storageState: { cookies: [], origins: [] } });

// A password someone else chose (generated on first boot, LOCALESS_ADMIN_PASSWORD, Add User) signs in, but opens only
// the "Choose a new password" form; the server refuses every other App API call until it is replaced. The seeded admin
// goes through it in auth.setup.ts; these tests use users of their own.
test.describe('First sign-in with a password someone else chose', () => {
  test('asks for a new password before the app opens, and the app opens with it', async ({ page, api, createUser, probe }) => {
    const user = await createUser({ role: 'admin', passwordChangeRequired: true });
    const newPassword = 'my-own-password';
    const login = new LoginPage(page);
    const form = new PasswordChangePage(page);

    // Pre-check: the user signs in, but may do nothing yet, not even as an admin.
    expect(await api.findUserByEmail(user.email)).toMatchObject({ role: 'admin', passwordChangeRequired: true });
    expect(await probe.accessOf(user.email, user.password)).toEqual({ signIn: true, role: 'admin', users: 403, spaces: 'refused' });

    // Action: sign in, find the app out of reach, choose a new password.
    await login.goto();
    await login.signIn(user.email, user.password);
    await form.expectShown();
    await page.goto('/features/welcome');
    await form.expectShown();
    await form.change(user.password, newPassword);

    // Post-check: in the app, also after a reload; the old password is gone, the new one opens everything.
    await login.expectSignedIn();
    await page.reload();
    await login.expectSignedIn();
    expect((await api.findUserByEmail(user.email))?.passwordChangeRequired).toBeUndefined();
    expect(await probe.canSignIn(user.email, user.password)).toBe(false);
    expect(await probe.accessOf(user.email, newPassword)).toEqual({ signIn: true, role: 'admin', users: 200, spaces: 'some' });
  });

  test('refuses a wrong current password and the same password again, and signs out', async ({ page, api, createUser, probe }) => {
    const user = await createUser({ passwordChangeRequired: true });
    const login = new LoginPage(page);
    const form = new PasswordChangePage(page);
    await login.goto();
    await login.signIn(user.email, user.password);
    await form.expectShown();

    // Wrong current password.
    await form.change('not-the-password', 'my-own-password');
    await expect(form.error()).toHaveText('The current password is incorrect.');
    // The same password again is no change.
    await form.change(user.password, user.password);
    await expect(form.error()).toHaveText('Choose a password different from the current one.');

    // Nothing changed: the old password still signs in, and still has to be replaced.
    await page.reload();
    await form.expectShown();
    expect((await api.findUserByEmail(user.email))?.passwordChangeRequired).toBe(true);
    expect(await probe.accessOf(user.email, user.password)).toMatchObject({ signIn: true, spaces: 'refused' });

    // Sign out leads back to the login page, signed out.
    await form.signOut();
    await expect(page).toHaveURL(/\/auth\/login/);
    await page.goto('/auth/password');
    await expect(page).toHaveURL(/\/auth\/login/);
  });
});
