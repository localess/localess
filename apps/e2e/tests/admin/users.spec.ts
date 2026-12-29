import { AdminUsersPage } from '../pages/admin-users.page';
import { cancel, choose, dialog, expectRowMenu, tokenReminder } from '../pages/dialogs';
import { dismissConfirmation, expectToast } from '../pages/notifications';
import { ResetPasswordPage } from '../pages/reset-password.page';
import { Shell } from '../pages/shell.page';
import { ADMIN } from '../support/env';
import { expect, test, type TestUser, uniqueId, uniqueName } from '../support/fixtures';

function newEmail(): string {
  return `${uniqueId('added-')}@e2e.localess.test`;
}

// Every test: pre-check (UI and API) → action (UI) → post-check (UI, again after a reload, API, and what the user
// can now do with their own session).
test.describe('Admin → Users', () => {
  test.describe('add', () => {
    test('as Admin: the user signs in with full access, and sees the admin area', async ({ page, api, cleanup, signInAs, probe }) => {
      const users = new AdminUsersPage(page);
      const email = newEmail();
      cleanup.user(email);

      // Pre-check: no such user.
      await users.goto(email);
      await expect(users.row(email)).toHaveCount(0);
      expect(await api.findUserByEmail(email)).toBeUndefined();
      expect((await probe.accessOf(email, 'admin-password')).signIn).toBe(false);

      // Action
      await users.add({ email, password: 'admin-password', displayName: 'New Admin', role: 'Admin', passwordChangeRequired: false });

      // Post-check
      await expect(await users.roleCell(email)).toHaveText('Admin');
      await expect(users.row(email)).toContainText('New Admin');
      await expect(users.status(email, 'Active')).toBeVisible();
      await page.reload();
      await users.find(email);
      await expect(await users.roleCell(email)).toHaveText('Admin');
      expect(await api.findUserByEmail(email)).toMatchObject({ email, displayName: 'New Admin', role: 'admin' });
      expect(await probe.accessOf(email, 'admin-password')).toMatchObject({ signIn: true, role: 'admin', users: 200, spaces: 'some' });
      const own = await signInAs({ id: '', email, password: 'admin-password' });
      await own.goto('/features/welcome');
      await expect(new Shell(own).navLink('Users')).toBeVisible();
    });

    test('as Space Admin: the user opens the space settings and sees no admin area', async ({
      page,
      api,
      cleanup,
      space,
      signInAs,
      probe,
    }) => {
      const users = new AdminUsersPage(page);
      const email = newEmail();
      cleanup.user(email);

      // Pre-check
      await users.goto(email);
      await expect(users.row(email)).toHaveCount(0);
      expect(await api.findUserByEmail(email)).toBeUndefined();

      // Action
      await users.add({ email, password: 'space-admin-password', role: 'Space Admin', passwordChangeRequired: false });

      // Post-check
      await expect(await users.roleCell(email)).toHaveText('Space Admin');
      await page.reload();
      await users.find(email);
      await expect(await users.roleCell(email)).toHaveText('Space Admin');
      expect(await api.findUserByEmail(email)).toMatchObject({ role: 'space_admin' });
      expect(await probe.accessOf(email, 'space-admin-password')).toMatchObject({ signIn: true, role: 'space_admin', users: 403 });
      const own = await signInAs({ id: '', email, password: 'space-admin-password' });
      await own.goto(`/features/spaces/${space.id}/dashboard`);
      await expect(new Shell(own).navLink('Settings')).toBeVisible();
      await expect(new Shell(own).navLink('Users')).toHaveCount(0);
    });

    test('by default the user must choose their own password at first sign-in', async ({ page, api, cleanup, probe }) => {
      const users = new AdminUsersPage(page);
      const email = newEmail();
      cleanup.user(email);

      // Pre-check: no such user; no box until a password is typed (none is needed: a reset link can set it), then ticked.
      await users.goto(email);
      await expect(users.row(email)).toHaveCount(0);
      expect(await api.findUserByEmail(email)).toBeUndefined();
      await page.getByRole('button', { name: 'Add User' }).click();
      const form = await dialog(page, 'Add User');
      const changeRequired = form.getByRole('checkbox', { name: 'Change password at first sign-in' });
      await expect(changeRequired).toHaveCount(0);
      await form.getByLabel('Password', { exact: true }).fill('given-password');
      await expect(changeRequired).toBeChecked();
      await form.getByRole('button', { name: 'Cancel' }).click();
      await expect(form).toBeHidden();

      // Action: add an editor, leaving the box as it is.
      await users.add({ email, password: 'given-password', role: 'Editor' });

      // Post-check: listed, and in the API the password must be replaced: it signs in, but opens nothing yet.
      await expect(await users.roleCell(email)).toHaveText('Editor');
      await page.reload();
      await users.find(email);
      await expect(await users.roleCell(email)).toHaveText('Editor');
      expect(await api.findUserByEmail(email)).toMatchObject({ role: 'editor', passwordChangeRequired: true });
      expect(await probe.accessOf(email, 'given-password')).toEqual({ signIn: true, role: 'editor', users: 403, spaces: 'refused' });
    });

    test('the global role is a list of None and the five roles, each with what it lets the user do', async ({ page }) => {
      const users = new AdminUsersPage(page);
      await users.goto();
      await page.getByRole('button', { name: 'Add User' }).click();
      const form = await dialog(page, 'Add User');
      const role = users.globalRole(form);

      // None is chosen at first; each item says what the role may do, and so does the line below the list.
      await expect(role).toHaveText('None');
      await role.click();
      const names = ['None', 'Viewer', 'Editor', 'Developer', 'Space Admin', 'Admin'];
      await expect(page.getByRole('option')).toHaveCount(names.length);
      for (const name of names) await expect(page.getByRole('option', { name, exact: true })).toHaveAccessibleDescription(/\S/);
      await page.getByRole('option', { name: 'Editor', exact: true }).click();
      await expect(role).toHaveText('Editor');
      await expect(form.getByText('Writes and publishes: contents, assets and translations.')).toBeVisible();
      // Still closing, the list shows Editor highlighted too: the keys would come before the next one is open.
      await expect(page.getByRole('listbox')).toHaveCount(0);

      // By keyboard, None included. The pointer goes first: the list opens under it, and what it is on becomes the active option.
      await page.mouse.move(0, 0);
      await role.press('Enter');
      await expect(page.getByRole('option', { name: 'Editor', exact: true })).toHaveAttribute('data-highlighted');
      await role.press('Home');
      await expect(page.getByRole('option', { name: 'None', exact: true })).toHaveAttribute('data-highlighted');
      await role.press('Enter');
      await expect(role).toHaveText('None');
      await form.getByRole('button', { name: 'Cancel' }).click();
      await expect(form).toBeHidden();
    });

    test('as None: the user signs in but has no access', async ({ page, api, cleanup, signInAs, probe }) => {
      const users = new AdminUsersPage(page);
      const email = newEmail();
      cleanup.user(email);

      // Pre-check
      await users.goto(email);
      await expect(users.row(email)).toHaveCount(0);

      // Action
      await users.add({ email, password: 'none-password', role: 'None', passwordChangeRequired: false });

      // Post-check
      await expect(await users.roleCell(email)).toHaveText('None');
      await page.reload();
      await users.find(email);
      await expect(await users.roleCell(email)).toHaveText('None');
      await expect(await users.spaceRolesCell(email)).toHaveText('No access yet');
      expect((await api.findUserByEmail(email))?.role ?? null).toBeNull();
      expect(await probe.accessOf(email, 'none-password')).toMatchObject({ signIn: true, role: null, users: 403, spaces: 'none' });
      const own = await signInAs({ id: '', email, password: 'none-password' });
      await own.goto('/features/welcome');
      await expect(own.getByText('Please contact your administrator to grant you access to resources.')).toBeVisible();
    });

    test('refuses an email that is already taken', async ({ page, api, createUser, probe }) => {
      const existing = await createUser({ role: 'viewer' });
      const users = new AdminUsersPage(page);

      // Pre-check: one user with that email.
      await users.goto(existing.email);
      await expect(users.row(existing.email)).toHaveCount(1);

      // Action
      await page.getByRole('button', { name: 'Add User' }).click();
      const form = page.getByRole('dialog').filter({ hasText: 'Add User' });
      await form.getByLabel('Email').fill(existing.email);
      await form.getByLabel('Password', { exact: true }).fill('another-password');
      await form.getByRole('button', { name: 'Add', exact: true }).click();

      // Post-check: an error, still one user, and the old password still works.
      await expectToast(page, 'User can not be added.');
      await expect(users.row(existing.email)).toHaveCount(1);
      expect((await api.listUsers()).filter(it => it.email === existing.email)).toHaveLength(1);
      expect((await probe.accessOf(existing.email, existing.password)).signIn).toBe(true);
    });
  });

  test.describe('for admins only', () => {
    test('a developer has no Users link, and the page sends them back', async ({ createUser, signInAs }) => {
      const developer = await createUser({ role: 'developer' });
      const own = await signInAs(developer);
      await own.goto('/features/welcome');
      await expect(new Shell(own).navLink('Users')).toHaveCount(0);

      await own.goto('/features/admin/users');
      await expect(own).not.toHaveURL(/\/admin\/users/);
      await expect(own.getByRole('button', { name: 'Add User' })).toHaveCount(0);
    });
  });

  test.describe('role and access', () => {
    test('changes the role Viewer → Admin → None → Editor; access follows each change', async ({ page, api, createUser, space, probe }) => {
      const user = await createUser({ role: 'viewer' });
      const users = new AdminUsersPage(page);
      const createFolder = () => probe.request.post(`/api/app/spaces/${space.id}/assets/folders`, { data: { name: uniqueId('folder-') } });

      // Pre-check: a viewer reads, writes nothing, no admin access.
      await users.goto(user.email);
      await expect(await users.roleCell(user.email)).toHaveText('Viewer');
      expect(await probe.accessOf(user.email, user.password)).toMatchObject({ role: 'viewer', users: 403, spaces: 'some' });
      expect((await createFolder()).status()).toBe(403);

      // Action 1: → Admin. Post-check.
      await users.editAccess(user.email, { role: 'Admin' });
      await expect(await users.roleCell(user.email)).toHaveText('Admin');
      expect(await api.findUserByEmail(user.email)).toMatchObject({ role: 'admin' });
      expect(await probe.accessOf(user.email, user.password)).toMatchObject({ role: 'admin', users: 200, spaces: 'some' });

      // Action 2: → None. Post-check.
      await users.editAccess(user.email, { role: 'None' });
      await expect(await users.roleCell(user.email)).toHaveText('None');
      expect((await api.findUserByEmail(user.email))?.role ?? null).toBeNull();
      expect(await probe.accessOf(user.email, user.password)).toMatchObject({ role: null, users: 403, spaces: 'none' });

      // Action 3: → Editor. Post-check (also after a reload): writes contents and assets, still no admin area.
      await users.editAccess(user.email, { role: 'Editor' });
      await page.reload();
      await users.find(user.email);
      await expect(await users.roleCell(user.email)).toHaveText('Editor');
      expect(await api.findUserByEmail(user.email)).toMatchObject({ role: 'editor' });
      expect(await probe.accessOf(user.email, user.password)).toMatchObject({ role: 'editor', users: 403 });
      expect((await createFolder()).status()).toBe(201);
    });
  });

  test.describe('space roles', () => {
    test('added with a role in one space: the user opens that space, and no other', async ({ page, api, space, cleanup, probe }) => {
      const users = new AdminUsersPage(page);
      const email = newEmail();
      cleanup.user(email);
      const otherName = uniqueName('Other');
      cleanup.space(otherName);
      const other = await api.createSpace(otherName);

      // Pre-check
      await users.goto(email);
      await expect(users.row(email)).toHaveCount(0);

      // Action
      await users.add({
        email,
        password: 'space-password',
        role: 'None',
        spaceRoles: [{ space: space.name, role: 'Editor' }],
        passwordChangeRequired: false,
      });

      // Post-check: listed, also after a reload; in the API; and what the user can open.
      await page.reload();
      await users.find(email);
      await expect(await users.roleCell(email)).toHaveText('None');
      await expect(await users.spaceRolesCell(email)).toHaveText(`${space.name}: Editor`);
      expect((await api.findUserByEmail(email))?.spaceMembers).toEqual([expect.objectContaining({ spaceId: space.id, role: 'editor' })]);
      expect(await probe.accessOf(email, 'space-password')).toMatchObject({ signIn: true, role: null, users: 403, spaces: 'some' });
      expect((await probe.request.get(`/api/app/spaces/${space.id}`)).status()).toBe(200);
      expect((await probe.request.get(`/api/app/spaces/${other.id}`)).status()).toBe(404);
    });

    test('adds, changes and removes the space roles of a user; one without effect says so', async ({
      page,
      api,
      space,
      cleanup,
      createUser,
    }) => {
      const otherName = uniqueName('Other');
      cleanup.space(otherName);
      const other = await api.createSpace(otherName);
      const user = await createUser({ role: 'viewer', spaceMembers: [{ spaceId: space.id, role: 'editor' }] });
      const users = new AdminUsersPage(page);
      const rolesOf = async () =>
        Object.fromEntries((await api.findUserByEmail(user.email))!.spaceMembers!.map(it => [it.spaceId, it.role]));

      // Pre-check
      await users.goto(user.email);
      await expect(await users.spaceRolesCell(user.email)).toHaveText(`${space.name}: Editor`);

      // Action 1: a second space, in which the role gives nothing more than the global one.
      let form = await users.openEditAccess(user.email, { spaceRoles: [{ space: other.name, role: 'Viewer' }] });
      await expect(
        (await users.spaceRoleRow(form, other.name)).getByText('No effect: the global role Viewer already gives as much.'),
      ).toBeVisible();
      await expect((await users.spaceRoleRow(form, space.name)).getByText('No effect')).toHaveCount(0);
      // Every other row's space is taken: the list of a new row does not offer it.
      await form.getByRole('button', { name: 'Add space' }).click();
      const newRow = users.spaceRoleRows(form).last();
      await newRow.getByRole('combobox', { name: 'Space', exact: true }).fill(space.name);
      await expect(page.getByText('No space found.')).toBeVisible();
      await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
      await newRow.getByRole('button', { name: 'Remove space role' }).click();
      await users.saveAccess(form);

      // Post-check
      await expect(await users.spaceRolesCell(user.email)).toContainText(`${other.name}: Viewer`);
      expect(await rolesOf()).toEqual({ [space.id]: 'editor', [other.id]: 'viewer' });

      // Action 2: one changed, one removed. Post-check, also after a reload.
      form = await users.openEditAccess(user.email, {});
      await choose(page, (await users.spaceRoleRow(form, space.name)).getByRole('combobox', { name: 'Role' }), 'Space Admin');
      await (await users.spaceRoleRow(form, other.name)).getByRole('button', { name: 'Remove space role' }).click();
      await users.saveAccess(form);
      await page.reload();
      await users.find(user.email);
      await expect(await users.spaceRolesCell(user.email)).toHaveText(`${space.name}: Space Admin`);
      expect(await rolesOf()).toEqual({ [space.id]: 'space_admin' });
    });

    test('an admin has none to give: theirs are kept, and apply again without the global role', async ({
      page,
      api,
      space,
      createUser,
    }) => {
      const user = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'developer' }] });
      const users = new AdminUsersPage(page);
      await users.goto(user.email);

      // Action 1: → Admin.
      const form = await users.openEditAccess(user.email, { role: 'Admin' });
      await expect(users.spaceRoleRows(form)).toHaveCount(0);
      await expect(form.getByText('An admin has full access to every space.')).toBeVisible();
      await users.saveAccess(form);
      await expect(await users.roleCell(user.email)).toHaveText('Admin');
      await expect(await users.spaceRolesCell(user.email)).toHaveText('—');

      // Action 2: → None.
      await users.editAccess(user.email, { role: 'None' });
      await expect(await users.spaceRolesCell(user.email)).toHaveText(`${space.name}: Developer`);
      expect(await api.findUserByEmail(user.email)).toMatchObject({ spaceMembers: [{ spaceId: space.id, role: 'developer' }] });
    });
  });

  test.describe('status', () => {
    test('disables a user (sign-in refused), then enables them again', async ({ page, api, createUser, probe }) => {
      const user = await createUser({ role: 'viewer' });
      const users = new AdminUsersPage(page);

      // Pre-check: active, can sign in.
      await users.goto(user.email);
      await expect(users.status(user.email, 'Active')).toBeVisible();
      expect(await api.findUserByEmail(user.email)).toMatchObject({ disabled: false });
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(true);

      // Action: disable. Post-check.
      await users.disable(user.email);
      await expect(users.status(user.email, 'Disabled')).toBeVisible();
      expect(await api.findUserByEmail(user.email)).toMatchObject({ disabled: true });
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(false);
      await page.reload();
      await users.find(user.email);
      await expect(users.status(user.email, 'Disabled')).toBeVisible();

      // Action: enable. Post-check.
      await users.enable(user.email);
      await expect(users.status(user.email, 'Active')).toBeVisible();
      expect(await api.findUserByEmail(user.email)).toMatchObject({ disabled: false });
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(true);
    });

    test('disabling signs out a user who is signed in', async ({ page, createUser, signInAs }) => {
      const user = await createUser({ role: 'viewer' });
      const own = await signInAs(user);
      const users = new AdminUsersPage(page);

      // Pre-check: the user's session works.
      expect((await own.request.get('/api/auth/me')).status()).toBe(200);

      // Action
      await users.goto(user.email);
      await users.disable(user.email);

      // Post-check: the session is gone.
      expect((await own.request.get('/api/auth/me')).status()).toBe(401);
      await own.goto('/features/welcome');
      await expect(own).toHaveURL(/\/auth\/login/);
    });

    // Delete is offered; the server refuses it for the last active admin only: TEST-PLAN open finding.
    test('the signed-in admin can not disable themself', async ({ page }) => {
      const users = new AdminUsersPage(page);
      await users.goto(ADMIN.email);
      await expectRowMenu(page, users.row(ADMIN.email), async menu => {
        await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible({ timeout: 1_000 });
        await expect(menu.getByRole('menuitem', { name: 'Disable' })).toHaveCount(0);
      });
    });
  });

  test.describe('password reset link', () => {
    test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

    test('copies a link that lets the user set a new password', async ({ page, signedOutPage, createUser, probe }) => {
      const user = await createUser({ role: 'viewer' });
      const users = new AdminUsersPage(page);

      // Pre-check: the current password works.
      await users.goto(user.email);
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(true);

      // Action: copy the link; the user opens it and sets a new password.
      const link = await users.copyResetLink(user.email);
      expect(link).toContain('/auth/reset/confirm?token=');
      const own = await signedOutPage();
      await own.goto(link);
      const reset = new ResetPasswordPage(own);
      await reset.setPassword('reset-password');
      await reset.expectChanged();

      // Post-check: only the new password works.
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(false);
      expect((await probe.accessOf(user.email, 'reset-password')).signIn).toBe(true);
    });
  });

  test.describe('delete', () => {
    test('deletes a user, who can then no longer sign in @smoke', async ({ page, api, createUser, probe }) => {
      const user = await createUser({ role: 'viewer' });
      const users = new AdminUsersPage(page);

      // Pre-check
      await users.goto(user.email);
      await expect(users.row(user.email)).toBeVisible();
      expect(await api.findUserByEmail(user.email)).toBeDefined();
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(true);

      // Action
      await users.delete(user.email);

      // Post-check
      await expect(users.row(user.email)).toHaveCount(0);
      expect(await api.findUserByEmail(user.email)).toBeUndefined();
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(false);
      await page.reload();
      await users.find(user.email);
      await expect(users.row(user.email)).toHaveCount(0);
    });

    test('a Space Admin: lowering, disabling and deleting remind of the tokens of their spaces; a developer has none', async ({
      page,
      api,
      space,
      createUser,
    }) => {
      const manager = await createUser({
        displayName: 'Mia Berger',
        role: null,
        spaceMembers: [{ spaceId: space.id, role: 'space_admin' }],
      });
      const developer = await createUser({ role: 'developer' });
      const users = new AdminUsersPage(page);
      const reminder = `Mia Berger could copy the tokens of ${space.name} and may still have some.`;
      const before = await api.findUserByEmail(manager.email);

      // Lowering: once the role chosen takes the tokens away.
      await users.goto(manager.email);
      const form = await users.openEditAccess(manager.email, {});
      await expect(tokenReminder(form)).toHaveCount(0);
      const row = await users.spaceRoleRow(form, space.name);
      await choose(page, row.getByRole('combobox', { name: 'Role' }), 'Editor');
      await expect(tokenReminder(form)).toContainText(reminder);
      await cancel(form);

      await users.action(manager.email, 'Disable');
      await expect(tokenReminder(await dialog(page, 'Disable User'))).toContainText(reminder);
      await dismissConfirmation(page, 'Disable User');

      await users.action(manager.email, 'Delete');
      const remove = tokenReminder(await dialog(page, 'Delete User'));
      await expect(remove).toContainText(reminder);
      await expect(remove).toContainText('Created By is empty on their tokens after this, so check first.');
      await dismissConfirmation(page, 'Delete User');
      expect(await api.findUserByEmail(manager.email)).toEqual(before);

      await users.find(developer.email);
      await users.action(developer.email, 'Delete');
      await expect(tokenReminder(await dialog(page, 'Delete User'))).toHaveCount(0);
      await dismissConfirmation(page, 'Delete User');
    });

    test('cancelling the confirmation keeps the user', async ({ page, api, createUser, probe }) => {
      const user: TestUser = await createUser({ role: 'viewer' });
      const users = new AdminUsersPage(page);

      // Pre-check
      await users.goto(user.email);
      await expect(users.row(user.email)).toBeVisible();

      // Action
      await users.action(user.email, 'Delete');
      const confirm = page.getByRole('dialog').filter({ hasText: 'Delete User' });
      await confirm.getByRole('button', { name: 'Cancel' }).click();
      await expect(confirm).toBeHidden();

      // Post-check
      await expect(users.row(user.email)).toBeVisible();
      expect(await api.findUserByEmail(user.email)).toBeDefined();
      expect((await probe.accessOf(user.email, user.password)).signIn).toBe(true);
    });
  });
});
