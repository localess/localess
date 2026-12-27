import { parseArgs } from 'node:util';

import { NestFactory } from '@nestjs/core';

import { loadConfig } from '../infra/config/config.js';
import { DATABASE, Database } from '../infra/database/database.module.js';
import { createSecretBox, rotateSecretFile, secretFile } from '../infra/secrets/secret-box.js';
import { STORAGE_DRIVER, StorageDriver } from '../infra/storage/storage.driver.js';
import { FirstAdminService } from '../modules/users/services/first-admin.service.js';
import { SealedValueRepository } from '../shared/repositories/sealed-value.repository.js';
import { runChecks } from './check.js';
import { CliModule } from './cli.module.js';

export const PASSWORD_ENV = 'LOCALESS_ADMIN_PASSWORD';

export const USAGE = `Usage: localess-server <command>

Commands:
  db:migrate                          Apply pending database migrations and exit
  check                               Report what this install has and lacks (exit 1 on failures)
  admin:create --email <email> [--name <name>]
                                      Create an administrator (and the "Hello World" space)
                                      The password is read from ${PASSWORD_ENV} or prompted for,
                                      never from a flag: argv is visible to other processes.
                                      One from ${PASSWORD_ENV} must be changed at first sign-in.
  secret:rotate                       Put a new key first in secret.key (the old ones still open what they sealed)
                                      With LOCALESS_SECRET_KEY set, prints the steps instead.
  secret:reseal                       Seal every saved secret again with the current key (exit 1 if one can't be
                                      opened). The server does it at boot when it has previous keys.`;

const ENV_ROTATION = `LOCALESS_SECRET_KEY is set: rotate it in the environment, on every instance.
  1. Add the new key to LOCALESS_SECRET_KEY_PREVIOUS (comma-separated) and restart: every instance can open its values.
  2. Make it LOCALESS_SECRET_KEY, put the old one in LOCALESS_SECRET_KEY_PREVIOUS, and restart.
  3. Run \`secret:reseal\`, then \`check\`: nothing left on the old key.
  4. Remove the old key from LOCALESS_SECRET_KEY_PREVIOUS and restart (keep a copy: older database backups need it).
With one instance, steps 1 and 2 can be one restart.`;

export interface CliIo {
  env: NodeJS.ProcessEnv;
  out(line: string): void;
  promptPassword(question: string): Promise<string>;
}

async function withContext<T>(
  env: NodeJS.ProcessEnv,
  run: (app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>) => Promise<T>,
): Promise<T> {
  // The boot-time first-admin hook must not race the command.
  const config = { ...loadConfig(env), firstAdmin: undefined };
  // Quiet by default; LOCALESS_LOG_LEVEL opts back into the boot log.
  const logger = env['LOCALESS_LOG_LEVEL'] ? config.logLevels : (['fatal', 'error', 'warn'] as const).slice();
  const app = await NestFactory.createApplicationContext(CliModule.forRoot(config), { logger });
  try {
    return await run(app);
  } finally {
    await app.close();
  }
}

/** Returns the process exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  // `pnpm localess -- <command>` forwards the `--` itself (npm swallows it); accept both forms.
  const [command, ...rest] = argv[0] === '--' ? argv.slice(1) : argv;
  switch (command) {
    case 'db:migrate':
      await withContext(io.env, async () => io.out('Database schema is up to date.'));
      return 0;

    case 'admin:create': {
      const { values } = parseArgs({ args: rest, options: { email: { type: 'string' }, name: { type: 'string' } } });
      if (!values.email) {
        io.out(USAGE);
        return 2;
      }
      // A password typed at the prompt was chosen by whoever signs in with it; one from the environment may be read
      // from the container's configuration long after, so it must be replaced at first sign-in.
      const fromEnv = io.env[PASSWORD_ENV];
      const password = fromEnv || (await io.promptPassword('Password for the new admin: '));
      const created = await withContext(io.env, app =>
        app.get(FirstAdminService).create({
          email: values.email!,
          password,
          displayName: values.name,
          passwordChangeRequired: Boolean(fromEnv),
        }),
      );
      io.out(`Created admin ${values.email} (user ${created.userId}) and the "Hello World" space (${created.spaceId}).`);
      return 0;
    }

    case 'check': {
      const results = await withContext(io.env, app =>
        runChecks(loadConfig(io.env), app.get<Database>(DATABASE), app.get<StorageDriver>(STORAGE_DRIVER)),
      );
      const mark = { ok: '✓', warn: '!', fail: '✗' } as const;
      for (const result of results) io.out(`${mark[result.status]} ${result.name}: ${result.detail}`);
      return results.some(it => it.status === 'fail') ? 1 : 0;
    }

    case 'secret:rotate': {
      const config = loadConfig(io.env);
      if (config.secretKey) {
        io.out(ENV_ROTATION);
        return 2;
      }
      let rotated: Awaited<ReturnType<typeof rotateSecretFile>>;
      try {
        rotated = await rotateSecretFile(config.dataDir);
      } catch (error) {
        io.out(`Can't rotate ${secretFile(config.dataDir)}: ${(error as Error).message}`);
        return 1;
      }
      io.out(
        `Key ${rotated.current} is now the current one in ${secretFile(config.dataDir)}; ${rotated.previous.join(', ')} still open what they sealed.`,
      );
      io.out(
        'Next: restart Localess (every instance): it moves the saved secrets to the new key. Once `check` shows nothing left on the old keys,',
      );
      io.out('delete their lines from the file, after keeping a copy apart from the database backups (older backups need them).');
      return 0;
    }

    case 'secret:reseal': {
      const config = loadConfig(io.env);
      const box = await createSecretBox(config, false);
      if (!box.available) {
        io.out(box.reason ?? 'No secret key.');
        return 1;
      }
      const result = await withContext(io.env, app => new SealedValueRepository(app.get<Database>(DATABASE)).reseal(box));
      io.out(`Sealed ${result.moved} value(s) again with key ${box.currentKeyId}; ${result.current} already were.`);
      for (const label of result.unreadable) {
        io.out(`Can't open ${label} (left as it is): add the key that sealed it to LOCALESS_SECRET_KEY_PREVIOUS, or enter it again.`);
      }
      return result.unreadable.length ? 1 : 0;
    }

    default:
      io.out(USAGE);
      return command && command !== 'help' && command !== '--help' ? 2 : 0;
  }
}
