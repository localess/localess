import { LoginPage } from '../pages/login.page';
import { expectToast } from '../pages/notifications';
import { SchemasPage } from '../pages/schemas.page';
import { Shell } from '../pages/shell.page';
import { expect, test, uniqueName } from '../support/fixtures';

const NO_ACCESS = 'Please contact your administrator to grant you access to resources.';
/** A changed role ends the change stream; the browser opens it again after a few seconds. */
const APPLIES_WITHIN = { timeout: 20_000 };

// A role in single spaces (`spaceMembers`), without or on top of the one in every space: the web follows the role of the
// open space. That the server enforces it, route by route: api/role-matrix.spec.ts.
test.describe('Roles in single spaces', () => {
  test('a user with a role in one space sees that space only, with what the role may do', async ({
    api,
    space,
    cleanup,
    createUser,
    signInAs,
  }) => {
    const otherName = uniqueName('Other');
    cleanup.space(otherName);
    const other = await api.createSpace(otherName);
    const page = await signInAs(await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'editor' }] }));
    const shell = new Shell(page);

    // Welcome: the space is there to open, nobody has to be asked for access.
    await page.goto('/features/welcome');
    await expect(shell.navLink('Translations')).toBeVisible();
    await expect(page.getByText(NO_ACCESS)).toHaveCount(0);

    // An editor's space: it writes, and has no settings.
    await page.goto(`/features/spaces/${space.id}/translations`);
    await expect(page.getByRole('button', { name: 'Add Translation' })).toBeVisible();
    await expect(shell.navLink('Settings')).toHaveCount(0);
    await shell.sidebar.getByRole('button', { name: space.name }).click();
    await expect(page.getByRole('menuitemradio')).toHaveText([space.name]);
    await page.keyboard.press('Escape');

    // The other space is one that does not exist: back to their own.
    await page.goto(`/features/spaces/${other.id}/translations`);
    await expectToast(page, 'Space not found');
    await expect(page).toHaveURL(new RegExp(`/spaces/${space.id}/dashboard`));
  });

  test('menus, buttons and guards follow the open space, also on a link into another one', async ({
    api,
    space,
    cleanup,
    createUser,
    signInAs,
  }) => {
    const otherName = uniqueName('Other');
    cleanup.space(otherName);
    const other = await api.createSpace(otherName);
    // Reads every space, runs `other`.
    const page = await signInAs(await createUser({ role: 'viewer', spaceMembers: [{ spaceId: other.id, role: 'space_admin' }] }));
    const shell = new Shell(page);

    await page.goto(`/features/spaces/${space.id}/translations`);
    await expect(page.getByPlaceholder('Search...')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Translation' })).toHaveCount(0);
    await expect(shell.navLink('Settings')).toHaveCount(0);

    await shell.switchSpace(other.name);
    await expect(shell.navLink('Settings')).toBeVisible();
    await shell.navLink('Translations').click();
    await expect(page.getByRole('button', { name: 'Add Translation' })).toBeVisible();

    // `other` is remembered now. A link into the space where they only read: decided on the role there.
    await page.goto(`/features/spaces/${space.id}/settings/general`);
    await expect(page).toHaveURL(/\/features\/welcome/);
    // And the other way round, with `space` remembered.
    await page.goto(`/features/spaces/${other.id}/settings/general`);
    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/spaces/${other.id}/settings/general`));
  });

  test('access given, changed and taken away shows on the open page, without a reload', async ({ api, space, createUser, signInAs }) => {
    test.slow();
    const user = await createUser({ role: null });
    const page = await signInAs(user);
    const shell = new Shell(page);

    // Pre-check: no access yet.
    await page.goto('/features/welcome');
    await expect(page.getByText(NO_ACCESS)).toBeVisible();
    await expect(shell.navLink('Translations')).toHaveCount(0);

    // Given: the space appears.
    await api.updateUser(user.id, { role: null, spaceMembers: [{ spaceId: space.id, role: 'viewer' }] });
    await expect(shell.navLink('Translations')).toBeVisible(APPLIES_WITHIN);
    await expect(page.getByText(NO_ACCESS)).toHaveCount(0);
    await shell.navLink('Translations').click();
    await expect(page.getByPlaceholder('Search...')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Translation' })).toHaveCount(0);

    // Changed: the same page offers more.
    await api.updateUser(user.id, { role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    await expect(page.getByRole('button', { name: 'Add Translation' })).toBeVisible(APPLIES_WITHIN);
    await expect(shell.navLink('Settings')).toBeVisible();

    // Taken away: the page of a space that can't be opened is left.
    await api.updateUser(user.id, { role: null, spaceMembers: [] });
    await expect(page).toHaveURL(/\/features\/welcome/, APPLIES_WITHIN);
    await expectToast(page, 'This space can no longer be opened');
    await expect(page.getByText(NO_ACCESS)).toBeVisible();

    // A role in every space, the admin's: the admin area too.
    await api.updateUser(user.id, { role: 'admin' });
    await expect(shell.navLink('Users')).toBeVisible(APPLIES_WITHIN);
    await expect(page.getByText(NO_ACCESS)).toHaveCount(0);
  });

  test('a page the lowered role may not open is left: Schemas for the dashboard, Admin for the start page', async ({
    api,
    space,
    createUser,
    signInAs,
  }) => {
    const developer = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'developer' }] });
    const admin = await createUser({ role: 'admin' });
    const [schemasPage, usersPage] = [await signInAs(developer), await signInAs(admin)];

    // In the middle of something: the dialog goes with the page.
    await new SchemasPage(schemasPage).goto(space.id);
    const create = await new SchemasPage(schemasPage).openCreate({ displayName: 'Never saved' });
    await api.updateUser(developer.id, { role: null, spaceMembers: [{ spaceId: space.id, role: 'editor' }] });
    await expect(schemasPage).toHaveURL(new RegExp(`/spaces/${space.id}/dashboard$`), APPLIES_WITHIN);
    await expectToast(schemasPage, 'Your role has changed');
    await expect(create).toBeHidden();
    await expect(new Shell(schemasPage).navLink('Schemas')).toHaveCount(0);

    await usersPage.goto('/features/admin/users');
    await expect(usersPage.getByRole('button', { name: 'Add User' })).toBeVisible();
    await api.updateUser(admin.id, { role: 'viewer' });
    await expect(usersPage).toHaveURL(/\/features\/welcome$/, APPLIES_WITHIN);
    await expectToast(usersPage, 'Your role has changed');
    await expect(new Shell(usersPage).navLink('Users')).toHaveCount(0);
  });

  test('who signs in next in the same tab gets their own spaces and role', async ({ api, space, cleanup, createUser, signInAs }) => {
    const otherName = uniqueName('Other');
    cleanup.space(otherName);
    const other = await api.createSpace(otherName);
    const first = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    const next = await createUser({ role: null, spaceMembers: [{ spaceId: other.id, role: 'viewer' }] });
    const page = await signInAs(first);
    const shell = new Shell(page);
    await page.goto(`/features/spaces/${space.id}/dashboard`);
    await expect(shell.navLink('Settings')).toBeVisible();

    await shell.logOut(first.email);
    await new LoginPage(page).signIn(next.email, next.password);

    await new LoginPage(page).expectSignedIn();
    await expect(shell.sidebar.getByRole('button', { name: other.name })).toBeVisible();
    await expect(shell.navLink('Translations')).toBeVisible();
    await expect(shell.navLink('Settings')).toHaveCount(0);

    // Their session's live updates work: a role changed now applies.
    await api.updateUser(next.id, { role: null, spaceMembers: [{ spaceId: other.id, role: 'space_admin' }] });
    await expect(shell.navLink('Settings')).toBeVisible(APPLIES_WITHIN);
  });
});
