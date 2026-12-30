import { readFile } from 'node:fs/promises';

import { expect, type Locator, type Page } from '@playwright/test';

/** A file for an upload. */
export interface FilePayload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** A JSON file, named as a user would save it. */
export function jsonFile(name: string, content: unknown): FilePayload {
  return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) };
}

/** Waits for the download `click` starts, and returns it as a file to upload again (its name and bytes). */
export async function downloadOf(page: Page, click: () => Promise<void>): Promise<FilePayload> {
  const downloading = page.waitForEvent('download');
  await click();
  const download = await downloading;
  return { name: download.suggestedFilename(), mimeType: 'application/json', buffer: await readFile(await download.path()) };
}

/** Drops a file on an element, as from the desktop. True when the app took it: else the browser opens the file in its place. */
export async function dropFile(target: Locator, file: FilePayload): Promise<boolean> {
  return target.evaluate(
    (element, { name, type, text }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text], name, { type }));
      const init = { bubbles: true, cancelable: true, dataTransfer };
      const over = element.dispatchEvent(new DragEvent('dragover', init));
      const drop = element.dispatchEvent(new DragEvent('drop', init));
      return !over && !drop;
    },
    { name: file.name, type: file.mimeType, text: file.buffer.toString('utf8') },
  );
}

/** Picks a file in a dialog, with the button that opens the browser's file chooser. */
export async function chooseFile(
  page: Page,
  form: Locator,
  file: FilePayload,
  button: 'Upload File' | 'Change' = 'Upload File',
): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await form.getByRole('button', { name: button, exact: true }).click();
  await (await chooser).setFiles(file);
  await expect(form.getByText(file.name, { exact: true })).toBeVisible();
}
