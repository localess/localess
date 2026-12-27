import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The generated first admin's sign-in, in `$LOCALESS_DATA_DIR`, readable by the server's user only. Written on first boot
 * when LOCALESS_ADMIN_PASSWORD is unset (`FirstAdminService`), removed once that admin chose their own password.
 */
export const INITIAL_ADMIN_FILE = 'initial-admin-password';

/** Writes (or replaces) the file; answers its path. */
export async function writeInitialAdminFile(dataDir: string, email: string, password: string): Promise<string> {
  const path = join(dataDir, INITIAL_ADMIN_FILE);
  await mkdir(dataDir, { recursive: true });
  await writeFile(path, `email: ${email}\npassword: ${password}\n`, { mode: 0o600 });
  // `mode` only applies to a new file: one left from an earlier database keeps its own.
  await chmod(path, 0o600);
  return path;
}

/** Removes the file when it holds `email`'s sign-in; one for another user, or none, stays as it is. */
export async function removeInitialAdminFile(dataDir: string, email: string): Promise<void> {
  const path = join(dataDir, INITIAL_ADMIN_FILE);
  const content = await readFile(path, 'utf8').catch(() => undefined);
  const fileEmail = content ? /^email: (.+)$/m.exec(content)?.[1]?.trim() : undefined;
  if (fileEmail?.toLowerCase() !== email.toLowerCase()) return;
  await rm(path, { force: true });
}
