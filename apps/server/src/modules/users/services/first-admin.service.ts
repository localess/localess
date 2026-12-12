import { randomBytes } from 'node:crypto';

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

/** 24 characters of base64url: 144 random bits. */
export function generatePassword(): string {
  return randomBytes(18).toString('base64url');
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
    if (!admin || (await this.firstAdminRepository.countUsers()) > 0) return;
    const email = admin.email ?? DEFAULT_ADMIN_EMAIL;
    if (admin.password) {
      await this.create({ email, password: admin.password, passwordChangeRequired: true });
      this.logger.log(`Created the first admin ${email} (password from LOCALESS_ADMIN_PASSWORD) and the "Hello World" space`);
      return;
    }
    const password = generatePassword();
    await this.create({ email, password, passwordChangeRequired: true });
    const file = await writeInitialAdminFile(this.config.dataDir, email, password).catch((error: unknown) => {
      this.logger.warn(`Could not write the initial admin password to ${this.config.dataDir}: ${String(error)}`);
      return undefined;
    });
    // `warn`, so it is printed at LOCALESS_LOG_LEVEL=warn too.
    this.logger.warn(
      [
        'Created the first admin and the "Hello World" space. Sign in and choose a new password:',
        `  email:    ${email}`,
        `  password: ${password}`,
        ...(file ? [`Also in ${file}, deleted once the password is changed.`] : []),
      ].join('\n'),
    );
  }

  async create(admin: FirstAdmin): Promise<{ userId: string; spaceId: string }> {
    if (admin.password.length < PASSWORD_MIN_LENGTH) {
      throw new Error(`The admin password must be at least ${PASSWORD_MIN_LENGTH} characters`);
    }
    if (await this.firstAdminRepository.existsEmail(admin.email)) {
      throw new ConflictException(`A user with the email ${admin.email} already exists`);
    }
    const passwordHash = await hashPassword(admin.password);
    return this.firstAdminRepository.createWithStarterSpace({
      email: admin.email,
      displayName: admin.displayName ?? DEFAULT_ADMIN_NAME,
      passwordHash,
      passwordChangeRequired: admin.passwordChangeRequired ?? false,
    });
  }
}
