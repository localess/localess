import { randomBytes } from 'node:crypto';

import { USER_DISPLAY_NAME_MAX_LENGTH } from '@localess/shared';
import { ConflictException, Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { hashPassword, PASSWORD_MIN_LENGTH } from '../../../auth/utils/password.js';
import { APP_CONFIG, type AppConfig } from '../../../infra/config/config.js';
import { writeInitialAdminFile } from '../../../shared/utils/initial-admin-file.js';
import { FirstAdminRepository } from '../repositories/first-admin.repository.js';

export const DEFAULT_ADMIN_NAME = 'Admin';
/** The first admin's email when LOCALESS_ADMIN_EMAIL is unset; they can change it in their profile. */
export const DEFAULT_ADMIN_EMAIL = 'admin@localess.local';

export interface FirstAdmin {
  email: string;
  password: string;
  displayName?: string;
  /** Someone other than the admin chose the password: it must be replaced at first sign-in. */
  passwordChangeRequired?: boolean;
}

function assertAdminPassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`The admin password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
}

/** 24 characters of base64url: 144 random bits. */
export function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

/**
 * The log message with a generated first admin's sign-in: the email and password in a box, so they stand out in a busy
 * log even without colours, and with `color` (Nest's rule: unless NO_COLOR is set) in bold bright green inside the
 * yellow of a warning.
 */
export function firstAdminBanner(sign: { email: string; password: string; file?: string }, color: boolean): string {
  const rows = [
    ['email:', sign.email],
    ['password:', sign.password],
  ] as const;
  const width = Math.max(...rows.map(([label, value]) => `${label.padEnd(10)}${value}`.length));
  // Nest wraps a warning in yellow (`\x1b[33m` … `\x1b[39m`): after a value, back to normal weight and yellow.
  const highlight = (value: string): string => (color ? `\x1b[1;92m${value}\x1b[22;33m` : value);
  const border = '─'.repeat(width + 4);
  return [
    'Created the first admin and the "Hello World" space. Sign in with this account and choose a new password:',
    '',
    `  ┌${border}┐`,
    ...rows.map(
      ([label, value]) => `  │  ${label.padEnd(10)}${highlight(value)}${' '.repeat(width - label.padEnd(10).length - value.length)}  │`,
    ),
    `  └${border}┘`,
    '',
    sign.file ? `Also in ${sign.file}, deleted once the password is changed.` : 'Write it down now: it is shown only this once.',
  ].join('\n');
}

/**
 * Creates the first administrator together with the "Hello World" starter space, in one transaction.
 * Deliberately not an HTTP endpoint, and the generated password is never shown on a page: an unauthenticated "claim the
 * admin account" route would let anyone who reaches a fresh install take it over.
 *
 * On boot, while the database has no users: LOCALESS_ADMIN_EMAIL (default `admin@localess.local`) with
 * LOCALESS_ADMIN_PASSWORD, or with a generated password printed in the log and written to
 * `$LOCALESS_DATA_DIR/initial-admin-password` (removed once it is changed). Either way the admin must choose a new
 * password at first sign-in. Also from the CLI (`admin:create`).
 */
@Injectable()
export class FirstAdminService implements OnApplicationBootstrap {
  private readonly logger = new Logger(FirstAdminService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly firstAdminRepository: FirstAdminRepository,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const admin = this.config.firstAdmin;
    // The usual boot: users exist, nothing to hash.
    if (!admin || (await this.firstAdminRepository.countUsers()) > 0) return;
    const email = admin.email ?? DEFAULT_ADMIN_EMAIL;
    const password = admin.password ?? generatePassword();
    assertAdminPassword(password);
    // Checked again under a lock: of instances booting at the same moment on an empty database, one creates the admin.
    const created = await this.firstAdminRepository.createFirstAdmin({
      email,
      displayName: DEFAULT_ADMIN_NAME,
      passwordHash: await hashPassword(password),
      passwordChangeRequired: true,
    });
    if (!created) {
      this.logger.debug('The first admin was created by another instance');
      return;
    }
    if (admin.password) {
      this.logger.log(`Created the first admin ${email} (password from LOCALESS_ADMIN_PASSWORD) and the "Hello World" space`);
      return;
    }
    const file = await writeInitialAdminFile(this.config.dataDir, email, password).catch((error: unknown) => {
      this.logger.warn(`Could not write the initial admin password to ${this.config.dataDir}: ${String(error)}`);
      return undefined;
    });
    // `warn`, so it is printed at LOCALESS_LOG_LEVEL=warn too.
    this.logger.warn(firstAdminBanner({ email, password, file }, !process.env['NO_COLOR']));
  }

  async create(admin: FirstAdmin): Promise<{ userId: string; spaceId: string }> {
    assertAdminPassword(admin.password);
    const displayName = admin.displayName?.trim();
    if (displayName && displayName.length > USER_DISPLAY_NAME_MAX_LENGTH) {
      throw new Error(`The admin's name can have at most ${USER_DISPLAY_NAME_MAX_LENGTH} characters`);
    }
    if (await this.firstAdminRepository.existsEmail(admin.email)) {
      throw new ConflictException(`A user with the email ${admin.email} already exists`);
    }
    const passwordHash = await hashPassword(admin.password);
    return this.firstAdminRepository.createWithStarterSpace({
      email: admin.email,
      displayName: displayName || DEFAULT_ADMIN_NAME,
      passwordHash,
      passwordChangeRequired: admin.passwordChangeRequired ?? false,
    });
  }
}
