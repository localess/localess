import { expect, type Page } from '@playwright/test';

/** Set on a toast `expectToast` has matched: the next call needs a new one. */
const SEEN = 'data-e2e-seen';

/**
 * Waits for a new toast (ngx-sonner) with this text, one no earlier call matched: after two saves in a row, the second
 * waits for its own toast, not the first one still on screen.
 */
export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  const toast = page.locator(`[data-sonner-toast]:not([${SEEN}])`).filter({ hasText: text }).first();
  await expect(toast).toBeVisible();
  await toast.evaluate((element, seen) => element.setAttribute(seen, ''), SEEN);
}

/** Confirms the open ConfirmationDialogComponent. */
export async function confirmDialog(page: Page, title: string): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ hasText: title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
}

/** Cancels the open ConfirmationDialogComponent: it closes, and nothing is done. */
export async function dismissConfirmation(page: Page, title: string): Promise<void> {
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: title }) });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
}
