import { expect, type Locator, type Page } from '@playwright/test';

import type { SpaceRoleLabel } from './admin-users.page';
import { choose, dialog } from './dialogs';
import { confirmDialog, expectToast } from './notifications';
import { cellUnder } from './table';

/** Space → Settings → Members (`/features/spaces/:spaceId/settings/members`). */
export class MembersPage {
  constructor(private readonly page: Page) {}

  /** The list; with `search`, narrowed to it (it holds every user with a global role too: the one meant may be on another page). */
  async goto(spaceId: string, search?: string): Promise<void> {
    await this.page.goto(`/features/spaces/${spaceId}/settings/members`);
    await expect(this.page.getByRole('button', { name: 'Add Member' })).toBeVisible();
    // The table has loaded once its total shows.
    await expect(this.page.getByText(/^\d+ total items$/)).toBeVisible();
    if (search !== undefined) await this.find(search);
  }

  /** Narrows the table to rows matching `text` (server-side search), once the server has answered it. */
  async find(text: string): Promise<void> {
    const answered = this.page.waitForResponse(
      response => response.url().includes('/members?') && new URL(response.url()).searchParams.get('search') === text,
    );
    const box = this.page.getByPlaceholder(/^Search/);
    await box.fill(text);
    await box.press('Enter');
    await answered;
  }

  row(email: string): Locator {
    return this.page.getByRole('row').filter({ hasText: email });
  }

  /** The role that counts in the space. */
  roleCell(email: string): Promise<Locator> {
    return cellUnder(this.page.getByRole('table'), this.row(email), 'Role in This Space');
  }

  /** `Global role` or `Space role`, and the other one when there is one. */
  sourceCell(email: string): Promise<Locator> {
    return cellUnder(this.page.getByRole('table'), this.row(email), 'Comes From');
  }

  button(email: string, name: 'Edit' | 'Remove'): Locator {
    return this.row(email).getByRole('button', { name, exact: true });
  }

  /** Opens "Add Member" and fills it, without saving. */
  async openAdd(email: string, role?: SpaceRoleLabel): Promise<Locator> {
    await this.page.getByRole('button', { name: 'Add Member' }).click();
    const form = await dialog(this.page, 'Add Member');
    await form.getByLabel('Email').fill(email);
    if (role) await this.chooseRole(form, role);
    return form;
  }

  async add(email: string, role: SpaceRoleLabel): Promise<void> {
    const form = await this.openAdd(email, role);
    await form.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(form).toBeHidden();
    await expectToast(this.page, 'Member has been added.');
  }

  /** Opens a member's Edit, without changing it. */
  async openEdit(email: string): Promise<Locator> {
    await this.button(email, 'Edit').click();
    return dialog(this.page, email);
  }

  async edit(email: string, role: SpaceRoleLabel): Promise<void> {
    const form = await this.openEdit(email);
    await this.chooseRole(form, role);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
    await expectToast(this.page, 'Member has been updated.');
  }

  /** Removes the space role; `says`: a part of what the confirmation tells. */
  async remove(email: string, says: string): Promise<void> {
    await this.button(email, 'Remove').click();
    await expect(await dialog(this.page, 'Remove Member')).toContainText(says);
    await confirmDialog(this.page, 'Remove Member');
    await expectToast(this.page, `The space role of '${email}' has been removed.`);
  }

  role(form: Locator): Locator {
    return form.getByRole('combobox', { name: 'Role in this space' });
  }

  async chooseRole(form: Locator, role: SpaceRoleLabel): Promise<void> {
    await choose(this.page, this.role(form), role);
    await expect(this.role(form)).toHaveText(role);
  }
}
