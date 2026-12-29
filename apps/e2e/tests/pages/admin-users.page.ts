import { expect, type Locator, type Page } from '@playwright/test';

import { choose, dialog, rowMenu } from './dialogs';
import { confirmDialog, expectToast } from './notifications';
import { cellUnder } from './table';

/** A role in one space, as the lists show it. */
export type SpaceRoleLabel = 'Space Admin' | 'Developer' | 'Editor' | 'Viewer';

/** A global role as its list and the Global Role column show it. */
export type RoleLabel = 'None' | 'Admin' | SpaceRoleLabel;

/** A row of "Space roles": the space's name, and the role there. */
export interface SpaceRoleInput {
  space: string;
  role: SpaceRoleLabel;
}

export interface UserAddInput {
  email: string;
  password: string;
  displayName?: string;
  role: RoleLabel;
  spaceRoles?: SpaceRoleInput[];
  /** `false` unticks "Change password at first sign-in" (ticked when the dialog opens). */
  passwordChangeRequired?: boolean;
}

export interface AccessInput {
  /** Left out: the global role stays as it is. */
  role?: RoleLabel;
  /** Rows added to those there are. */
  spaceRoles?: SpaceRoleInput[];
}

/** Admin → Users (`/features/admin/users`). */
export class AdminUsersPage {
  constructor(private readonly page: Page) {}

  /** The list; with `search`, narrowed to it (one page is listed: a given user may be on another). */
  async goto(search?: string): Promise<void> {
    await this.page.goto('/features/admin/users');
    await expect(this.page.getByRole('button', { name: 'Add User' })).toBeVisible();
    // The table has loaded once its total shows (one page is listed: a given user may be on another).
    await expect(this.page.getByText(/^\d+ total items$/)).toBeVisible();
    if (search !== undefined) await this.find(search);
  }

  /** Narrows the table to rows matching `text` (server-side search), once the server has answered it. */
  async find(text: string): Promise<void> {
    const answered = this.page.waitForResponse(
      response =>
        response.url().includes('/api/app/users?') && new URL(response.url()).searchParams.get('search') === (text.trim() || null),
    );
    const box = this.page.getByPlaceholder(/^Search/);
    await box.fill(text);
    // The search runs on Enter; an emptied box shows every row again by itself.
    if (text) await box.press('Enter');
    await answered;
  }

  row(email: string): Locator {
    return this.page.getByRole('row').filter({ hasText: email });
  }

  /** The Global Role column of a user's row: the role's label (`Editor`), or `None`. */
  roleCell(email: string): Promise<Locator> {
    return cellUnder(this.page.getByRole('table'), this.row(email), 'Global Role');
  }

  /** The Space Roles column: a badge per space role (`Shop: Editor`), `—`, or `No access yet`. */
  spaceRolesCell(email: string): Promise<Locator> {
    return cellUnder(this.page.getByRole('table'), this.row(email), 'Space Roles');
  }

  /** The Active column's icon: "User is Active" or "User is Disabled". */
  status(email: string, status: 'Active' | 'Disabled'): Locator {
    return this.row(email).getByRole('img', { name: `User is ${status}` });
  }

  async add(input: UserAddInput): Promise<void> {
    await this.page.getByRole('button', { name: 'Add User' }).click();
    const form = await dialog(this.page, 'Add User');
    await form.getByLabel('Email').fill(input.email);
    await form.getByLabel('Password', { exact: true }).fill(input.password);
    if (input.passwordChangeRequired === false) {
      // The Spartan checkbox is a button with role checkbox: clicked, not `uncheck()`ed. Ticked when the dialog opens.
      const changeRequired = form.getByRole('checkbox', { name: 'Change password at first sign-in' });
      await expect(changeRequired).toBeChecked();
      await changeRequired.click();
      await expect(changeRequired).not.toBeChecked();
    }
    if (input.displayName) await form.getByLabel('Display Name').fill(input.displayName);
    await this.fillAccess(form, input);
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(form).toBeHidden();
    await expectToast(this.page, 'User has been added.');
  }

  /** Edit: the global role and the space roles (all the admin can change on an existing user). */
  async editAccess(email: string, input: AccessInput): Promise<void> {
    await this.saveAccess(await this.openEditAccess(email, input));
  }

  /** Saves an open Edit and waits for the toast. */
  async saveAccess(form: Locator): Promise<void> {
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
    await expectToast(this.page, 'User has been updated.');
  }

  /** Opens Edit and fills it, without saving. */
  async openEditAccess(email: string, input: AccessInput): Promise<Locator> {
    await this.action(email, 'Edit');
    const form = await dialog(this.page, email);
    await this.fillAccess(form, input);
    return form;
  }

  private async fillAccess(form: Locator, { role, spaceRoles = [] }: AccessInput): Promise<void> {
    if (role) await this.chooseRole(form, role);
    for (const spaceRole of spaceRoles) await this.addSpaceRole(form, spaceRole);
  }

  /** The list of the global role: None, Viewer, Editor, Developer, Space Admin, Admin. */
  globalRole(form: Locator): Locator {
    return form.getByRole('combobox', { name: 'Global role' });
  }

  async chooseRole(form: Locator, role: RoleLabel): Promise<void> {
    await choose(this.page, this.globalRole(form), role);
    await expect(this.globalRole(form)).toHaveText(role);
  }

  /** The rows below "Space roles", one per space. */
  spaceRoleRows(form: Locator): Locator {
    return form.getByRole('group', { name: /^Space role \d+$/ });
  }

  /** The row that names `space`. */
  async spaceRoleRow(form: Locator, space: string): Promise<Locator> {
    const rows = this.spaceRoleRows(form);
    for (const row of await rows.all()) {
      if ((await row.getByRole('combobox', { name: 'Space', exact: true }).inputValue()) === space) return row;
    }
    throw new Error(`No space role for '${space}'`);
  }

  async addSpaceRole(form: Locator, { space, role }: SpaceRoleInput): Promise<void> {
    const rows = this.spaceRoleRows(form);
    const count = await rows.count();
    await form.getByRole('button', { name: 'Add space' }).click();
    await expect(rows).toHaveCount(count + 1);
    const row = rows.last();
    const picker = row.getByRole('combobox', { name: 'Space', exact: true });
    await picker.fill(space);
    await this.page.getByRole('option', { name: space, exact: true }).click();
    await expect(picker).toHaveValue(space);
    await choose(this.page, row.getByRole('combobox', { name: 'Role' }), role);
  }

  async action(email: string, item: string): Promise<void> {
    await rowMenu(this.page, this.row(email), item);
  }

  async disable(email: string): Promise<void> {
    await this.action(email, 'Disable');
    await confirmDialog(this.page, 'Disable User');
    await expectToast(this.page, `User '${email}' has been disabled.`);
  }

  async enable(email: string): Promise<void> {
    await this.action(email, 'Enable');
    await expectToast(this.page, `User '${email}' has been enabled.`);
  }

  async delete(email: string): Promise<void> {
    await this.action(email, 'Delete');
    await confirmDialog(this.page, 'Delete User');
    await expectToast(this.page, `User '${email}' has been deleted.`);
  }

  /** Copies the user's password reset link to the clipboard (needs clipboard permissions) and returns it. */
  async copyResetLink(email: string): Promise<string> {
    await this.action(email, 'Copy password reset link');
    await expectToast(this.page, `Password reset link for '${email}' copied to clipboard.`);
    return this.page.evaluate(() => navigator.clipboard.readText());
  }
}
