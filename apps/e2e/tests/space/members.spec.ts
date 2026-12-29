import { cancel, dialog, tokenReminder } from '../pages/dialogs';
import { MembersPage } from '../pages/members.page';
import { dismissConfirmation, expectToast, recordToasts } from '../pages/notifications';
import { Shell } from '../pages/shell.page';
import { createManagementToken, tokensOf, TokensPage } from '../pages/tokens.page';
import { expect, test, uniqueId } from '../support/fixtures';

/** A changed role ends the change stream; the browser opens it again after a few seconds. */
const APPLIES_WITHIN = { timeout: 20_000 };

// Space Settings → Members, as a space admin with a role in this space only: what they may do for their own space. That
// the server keeps every other role out: api/role-matrix.spec.ts.
test.describe('Space Settings → Members', () => {
  test('adds someone by their email, changes their role and removes them; access follows @smoke', async ({
    space,
    createUser,
    signInAs,
    probe,
  }) => {
    const owner = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    const user = await createUser({ role: null });
    const members = new MembersPage(await signInAs(owner));
    const spaceStatus = async () => {
      await probe.accessOf(user.email, user.password);
      return (await probe.request.get(`/api/app/spaces/${space.id}`)).status();
    };
    const createFolder = () => probe.request.post(`/api/app/spaces/${space.id}/assets/folders`, { data: { name: 'Images' } });

    // Pre-check: not listed, and the space does not exist for them.
    await members.goto(space.id, user.email);
    await expect(members.row(user.email)).toHaveCount(0);
    expect(await spaceStatus()).toBe(404);

    // Added: listed without a reload.
    await members.add(user.email, 'Viewer');
    await expect(await members.roleCell(user.email)).toHaveText('Viewer');
    await expect(await members.sourceCell(user.email)).toHaveText('Space role');
    expect(await spaceStatus()).toBe(200);
    expect((await createFolder()).status()).toBe(403);

    // Changed.
    await members.edit(user.email, 'Editor');
    await expect(await members.roleCell(user.email)).toHaveText('Editor');
    expect((await createFolder()).status()).toBe(201);

    // Removed.
    await members.remove(user.email, 'They can no longer open this space.');
    await expect(members.row(user.email)).toHaveCount(0);
    expect(await spaceStatus()).toBe(404);
  });

  test('refuses an email nobody has, and a user who is a member already, in the dialog', async ({ page, api, space, createUser }) => {
    const user = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'viewer' }] });
    const members = new MembersPage(page);
    await members.goto(space.id, user.email);

    const form = await members.openAdd('nobody@e2e.localess.test');
    const add = form.getByRole('button', { name: 'Add', exact: true });
    await add.click();
    await expect(form.getByText('No user has this email. An admin can add them in Admin → Users.')).toBeVisible();

    // Another email: the message goes, until that one is refused.
    await form.getByLabel('Email').fill(user.email.toUpperCase());
    await expect(form.getByText('No user has this email.')).toHaveCount(0);
    await add.click();
    await expect(form.getByText('This user already has a role in this space.')).toBeVisible();
    await cancel(form);

    await expect(await members.roleCell(user.email)).toHaveText('Viewer');
    expect((await api.findUserByEmail(user.email))?.spaceMembers).toEqual([expect.objectContaining({ role: 'viewer' })]);
  });

  test('a global role is shown and stays: a higher one is given in the space, and taken away again', async ({
    page,
    api,
    space,
    createUser,
  }) => {
    const developer = await createUser({ role: 'developer' });
    const everywhere = await createUser({ role: 'space_admin' });
    const members = new MembersPage(page);

    // Nothing is higher than Space Admin in a space: no button.
    await members.goto(space.id, everywhere.email);
    await expect(await members.sourceCell(everywhere.email)).toHaveText('Global role');
    await expect(members.button(everywhere.email, 'Edit')).toHaveCount(0);
    await expect(members.button(everywhere.email, 'Remove')).toHaveCount(0);

    await members.find(developer.email);
    await expect(await members.roleCell(developer.email)).toHaveText('Developer');
    await expect(members.button(developer.email, 'Remove')).toHaveCount(0);

    // Given: the dialog starts with the next higher role, and says when one gives nothing.
    const form = await members.openEdit(developer.email);
    await expect(members.role(form)).toHaveText('Space Admin');
    await members.chooseRole(form, 'Editor');
    await expect(form.getByText('No effect: the global role Developer already gives as much.')).toBeVisible();
    await members.chooseRole(form, 'Space Admin');
    await form.getByRole('button', { name: 'Save' }).click();
    await expectToast(page, 'Member has been updated.');
    await expect(await members.roleCell(developer.email)).toHaveText('Space Admin');
    await expect(await members.sourceCell(developer.email)).toContainText('Global role: Developer');

    // Taken away: the global role is what they are left with.
    await members.remove(developer.email, 'The global role stays: they are Developer in this space from now on.');
    await expect(await members.roleCell(developer.email)).toHaveText('Developer');
    await expect(await members.sourceCell(developer.email)).toHaveText('Global role');
    expect(await api.findUserByEmail(developer.email)).toMatchObject({ role: 'developer', spaceMembers: [] });
  });

  test('a user an admin deletes goes from the open list, without a reload', async ({ api, space, createUser, signInAs, cleanup }) => {
    const owner = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    const email = `${uniqueId('gone-')}@e2e.localess.test`;
    cleanup.user(email);
    const user = await api.createUser({ email, password: 'secret1', role: null, spaceMembers: [{ spaceId: space.id, role: 'editor' }] });
    const members = new MembersPage(await signInAs(owner));
    // Pre-check: both are listed.
    await members.goto(space.id);
    await expect(await members.roleCell(email)).toHaveText('Editor');
    await expect(await members.roleCell(owner.email)).toHaveText('Space Admin');

    await api.deleteUser(user.id);

    await expect(members.row(email)).toHaveCount(0);
    await expect(members.row(owner.email)).toBeVisible();
    expect(await api.findUserByEmail(email)).toBeUndefined();
  });

  test('a space admin who removes themself leaves the space', async ({ space, createUser, signInAs }) => {
    const owner = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    const page = await signInAs(owner);
    const members = new MembersPage(page);
    await members.goto(space.id, owner.email);

    await members.remove(owner.email, 'You can no longer open this space');

    await expect(page).toHaveURL(/\/features\/welcome/, APPLIES_WITHIN);
    await expect(new Shell(page).navLink('Settings')).toHaveCount(0);
  });

  test('a space admin who lowers their own role leaves the settings for the dashboard, told why and without an error', async ({
    space,
    createUser,
    signInAs,
    probe,
  }) => {
    const owner = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    const page = await signInAs(owner);
    const shell = new Shell(page);
    const members = new MembersPage(page);
    await members.goto(space.id, owner.email);
    await expect(shell.navLink('Settings')).toBeVisible();
    const toasts = await recordToasts(page);

    await members.edit(owner.email, 'Editor');

    await expect(page).toHaveURL(new RegExp(`/spaces/${space.id}/dashboard$`), APPLIES_WITHIN);
    await expectToast(page, /Your role has changed.*You can no longer open this page\./);
    await expect(shell.navLink('Settings')).toHaveCount(0);
    // What an editor may do still works.
    await shell.navLink('Translations').click();
    await expect(page.getByRole('button', { name: 'Add Translation' })).toBeVisible();
    // Nothing else was said: no "Members can not be loaded." from the list that reloads with the lower role.
    expect(await toasts()).toEqual([expect.stringContaining('Member has been updated.'), expect.stringContaining('Your role has changed')]);
    await probe.accessOf(owner.email, owner.password);
    expect((await probe.request.get(`/api/app/spaces/${space.id}/members`)).status()).toBe(403);
  });

  test('a Space Admin who is lowered or removed: the dialogs name the management tokens they created, the toast leads there', async ({
    page,
    api,
    space,
    createUser,
    signInAs,
  }) => {
    const user = await createUser({ displayName: 'Mia Berger', role: null, spaceMembers: [{ spaceId: space.id, role: 'space_admin' }] });
    await createManagementToken(await signInAs(user), space.id, 'CI pipeline');
    // Someone else's is not named.
    await api.createToken(space.id, { name: 'Not theirs', type: 'management' });
    const members = new MembersPage(page);
    await members.goto(space.id, user.email);

    // Removing: named, with the hint to tell it by. Cancelled: nothing changed.
    await members.button(user.email, 'Remove').click();
    const remove = await dialog(page, 'Remove Member');
    await expect(tokenReminder(remove)).toContainText('Mia Berger created these management tokens and may still have them.');
    await expect(tokenReminder(remove).getByRole('listitem')).toHaveText([/CI pipeline.*mgt_/]);
    await dismissConfirmation(page, 'Remove Member');
    await expect(await members.roleCell(user.email)).toHaveText('Space Admin');

    // Lowering: only once a lower role is chosen.
    const form = await members.openEdit(user.email);
    await expect(members.role(form)).toHaveText('Space Admin');
    await expect(tokenReminder(form)).toHaveCount(0);
    await members.chooseRole(form, 'Editor');
    await expect(tokenReminder(form).getByRole('listitem')).toHaveText([/CI pipeline/]);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
    await expect(await members.roleCell(user.email)).toHaveText('Editor');

    // The toast leads to the tokens, which work on: it is for the space admin to say which go.
    await page.getByRole('button', { name: 'Access Tokens' }).click();
    await expect(page).toHaveURL(new RegExp(`/spaces/${space.id}/settings/tokens$`));
    await expect(await new TokensPage(page).createdByCell('CI pipeline')).toContainText('No longer a Space Admin');
    expect((await tokensOf(api, space.id)).map(it => it.name).sort()).toEqual(['CI pipeline', 'Not theirs']);

    // An editor has no tokens to give back: no reminder.
    await members.goto(space.id, user.email);
    await members.button(user.email, 'Remove').click();
    const removeEditor = await dialog(page, 'Remove Member');
    await expect(removeEditor).toContainText('They can no longer open this space.');
    await expect(tokenReminder(removeEditor)).toHaveCount(0);
    await dismissConfirmation(page, 'Remove Member');
  });
});
