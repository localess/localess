import { isIP } from 'node:net';
import { resolve } from 'node:path';

import { INSTANCE_COLORS, type InstanceLabel, type IntegrationId, PASSWORD_MIN_LENGTH, type TranslatePrimary } from '@localess/shared';
import { zBoolean } from '@localess/shared/zod';
import type { LogLevel } from '@nestjs/common';
import { z } from 'zod';

import { parseStorageUrl, type StorageLocation, unknownStorageVariables } from './storage-url.js';

export const APP_CONFIG = Symbol('APP_CONFIG');

/** An env var set to an empty string (`LOCALESS_ADMIN_PASSWORD=` in a Compose file) counts as unset. */
const blankAsUnset = (value: unknown): unknown => (value === '' ? undefined : value);

const optionalText = z.preprocess(blankAsUnset, z.string().optional());

const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().default('0.0.0.0'),
    // Unencrypted HTTP/2 (h2c) instead of HTTP/1, for Cloud Run with --use-http2 (no 32 MiB limit then). Never both:
    // HTTP/1 requests, browsers' included, get no answer.
    LOCALESS_HTTP2: zBoolean.default(false),
    // When unset, an embedded Postgres is started inside LOCALESS_DATA_DIR.
    DATABASE_URL: z.string().url().optional(),
    // Defaults to `.data` in the repository root, resolved from this file (src/, dist/ and dist-dev/ are equally
    // deep), so the server, `pnpm dev` and the CLI share one directory whatever the working directory.
    LOCALESS_DATA_DIR: z.string().default(resolve(import.meta.dirname, '../../../../../.data')),
    // Where uploaded files and generated renditions are stored: the bucket this names (`parseStorageUrl`), else a folder.
    LOCALESS_STORAGE_URL: optionalText,
    // The folder, without a bucket. Defaults to `$LOCALESS_DATA_DIR/storage`.
    LOCALESS_STORAGE_DIR: z.string().optional(),
    // The S3 credentials of an R2 API token (Object Read & Write). AWS's and Google's clients find their own.
    LOCALESS_R2_ACCESS_KEY_ID: optionalText,
    LOCALESS_R2_SECRET_ACCESS_KEY: optionalText,
    LOCALESS_EMBEDDED_PG_PORT: z.coerce.number().int().positive().default(5433),
    // Angular build output served by @fastify/static. Set to an empty string to serve the API only.
    // Minimum level printed; `debug`/`verbose` include the embedded Postgres server log.
    LOCALESS_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'log', 'debug', 'verbose']).default('log'),
    // First admin, created on boot only while the database has no users: this email (default admin@localess.local) and
    // password (default: generated, printed in the log and written to $LOCALESS_DATA_DIR/initial-admin-password).
    // Either way it must be changed at first sign-in. Unset or blank: the default.
    LOCALESS_ADMIN_EMAIL: z.preprocess(blankAsUnset, z.string().email().optional()),
    LOCALESS_ADMIN_PASSWORD: z.preprocess(
      blankAsUnset,
      z.string().min(PASSWORD_MIN_LENGTH, `LOCALESS_ADMIN_PASSWORD must be at least ${PASSWORD_MIN_LENGTH} characters`).optional(),
    ),
    // Public origin (https://cms.example.com). Used for reset links; defaults to the request's origin.
    // Required when LOCALESS_SMTP_URL is set: reset emails always link to it.
    // The proxies whose X-Forwarded-For / -Proto / -Host are believed: comma-separated IPs, CIDRs, or `loopback`,
    // `linklocal`, `uniquelocal` (127/8, 169.254/16, the private ranges, and their IPv6 counterparts); `none` for none.
    // The client address (login rate limits, sessions) is the last one in X-Forwarded-For that isn't one of them.
    LOCALESS_TRUST_PROXY: z.string().default('loopback,linklocal,uniquelocal'),
    LOCALESS_PUBLIC_URL: z.string().url().optional(),
    // Shown on the login page.
    LOCALESS_LOGIN_MESSAGE: z.string().default(''),
    // The label that tells installations apart (for example production and test); unset or blank: no label.
    LOCALESS_INSTANCE_NAME: z.string().max(100).optional(),
    LOCALESS_INSTANCE_COLOR: z.enum(INSTANCE_COLORS).default('primary'),
    // smtp(s)://user:pass@host:port — enables password reset emails. Without it admins copy reset links instead.
    LOCALESS_SMTP_URL: z.string().optional(),
    LOCALESS_SMTP_FROM: z.string().default('Localess <no-reply@localhost>'),
    // ffmpeg binary for video thumbnails; defaults to `ffmpeg` on the PATH.
    LOCALESS_FFMPEG_PATH: z.string().optional(),
    // Lets webhooks reach loopback/private addresses (local development only; SSRF protection otherwise).
    // Days a webhook delivery log is kept.
    LOCALESS_WEBHOOK_LOG_DAYS: z.coerce.number().int().positive().default(30),
    LOCALESS_WEBHOOK_ALLOW_INTERNAL: zBoolean.default(false),
    // Integrations (Admin → Settings → Integrations). Each one set here is env-locked: the UI shows it read-only.
    // Machine translation: DeepL with DEEPL_API_KEY, Google Cloud Translation with GOOGLE_CLOUD_PROJECT (credentials via
    // GOOGLE_APPLICATION_CREDENTIALS / ADC). LOCALESS_TRANSLATE_PROVIDER=stub echoes inputs (development and tests).
    DEEPL_API_KEY: z.string().optional(),
    // DeepL's API origin (tests, proxies); deepl-node picks Free or Pro from the key when unset.
    LOCALESS_DEEPL_API_URL: z.string().url().optional(),
    GOOGLE_CLOUD_PROJECT: z.string().optional(),
    LOCALESS_GOOGLE_TRANSLATE_LOCATION: z.string().default('global'),
    LOCALESS_TRANSLATE_PROVIDER: z.enum(['stub']).optional(),
    // Which provider is tried first when both are connected; locks the choice in the UI when set.
    LOCALESS_TRANSLATE_PRIMARY: z.enum(['deepl', 'google']).optional(),
    // Unsplash plugin (asset picker).
    UNSPLASH_API_KEY: z.string().optional(),
    LOCALESS_UNSPLASH_API_URL: z.string().url().default('https://api.unsplash.com'),
    // Encrypts the keys saved in the UI (integrations, webhook secrets and headers). Unset: generated once into $LOCALESS_DATA_DIR/secret.key.
    LOCALESS_SECRET_KEY: z.preprocess(blankAsUnset, z.string().min(32).optional()),
    // Keys from before a rotation, comma-separated: they still open values, never seal (`localess secret:reseal` moves them).
    LOCALESS_SECRET_KEY_PREVIOUS: z
      .string()
      .optional()
      .transform(value =>
        (value ?? '')
          .split(',')
          .map(it => it.trim())
          .filter(Boolean),
      )
      .refine(keys => keys.every(it => it.length >= 32), 'every key in LOCALESS_SECRET_KEY_PREVIOUS must have at least 32 characters'),
    // Largest accepted asset/import upload, in megabytes.
    LOCALESS_UPLOAD_MAX_MB: z.coerce.number().int().positive().default(1024),
    // Run export/import tasks on this instance (turn off on API-only replicas).
    LOCALESS_TASK_WORKER: zBoolean.default(true),
    // Tasks one instance runs at once; imports hold their file's entries in memory, so raise it only with the RAM.
    LOCALESS_TASK_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
    // Test-only space templates (large generated data): development and e2e, never production.
    LOCALESS_TEST_TEMPLATES: zBoolean.default(false),
    LOCALESS_STATIC_DIR: z.string().default(resolve(import.meta.dirname, '../../../../web/dist/browser')),
  })
  .superRefine((env, ctx) => {
    const trustProxy = parseTrustProxy(env.LOCALESS_TRUST_PROXY);
    if (typeof trustProxy === 'string') ctx.addIssue({ code: 'custom', path: ['LOCALESS_TRUST_PROXY'], message: trustProxy });
    const bucket = env.LOCALESS_STORAGE_URL ? parseStorageUrl(env.LOCALESS_STORAGE_URL) : undefined;
    if (typeof bucket === 'string') ctx.addIssue({ code: 'custom', path: ['LOCALESS_STORAGE_URL'], message: bucket });
    else if (bucket?.type === 'r2') {
      for (const name of ['LOCALESS_R2_ACCESS_KEY_ID', 'LOCALESS_R2_SECRET_ACCESS_KEY'] as const) {
        if (env[name]) continue;
        ctx.addIssue({ code: 'custom', path: [name], message: `${name} is required when LOCALESS_STORAGE_URL is a Cloudflare R2 bucket.` });
      }
    }
    // A reset email built from the request's origin would link to whatever Host / X-Forwarded-Host the caller sent.
    if (env.LOCALESS_SMTP_URL && !env.LOCALESS_PUBLIC_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['LOCALESS_PUBLIC_URL'],
        message:
          'LOCALESS_PUBLIC_URL is required when LOCALESS_SMTP_URL is set: reset emails must link to the public origin, not to the Host header of the request.',
      });
    }
  });

const TRUST_PROXY_NAMES = ['loopback', 'linklocal', 'uniquelocal'];

/**
 * LOCALESS_TRUST_PROXY as Fastify's `trustProxy`: the list, or false for `none`; a string is why it's refused. No `true`:
 * trusting every hop lets any client choose its address by sending X-Forwarded-For.
 */
function parseTrustProxy(value: string): string[] | false | string {
  const entries = value
    .split(',')
    .map(it => it.trim())
    .filter(Boolean);
  if (entries.length === 1 && entries[0] === 'none') return false;
  const invalid = entries.filter(it => !TRUST_PROXY_NAMES.includes(it) && !isIpOrCidr(it));
  if (!entries.length || invalid.length) {
    const got = invalid.length ? invalid.map(it => `'${it}'`).join(', ') : 'nothing';
    return `LOCALESS_TRUST_PROXY must list IPs, CIDRs or ${TRUST_PROXY_NAMES.join(', ')} (or be none); got ${got}. Trusting every proxy (true) is not offered: it lets any client choose its address.`;
  }
  return entries;
}

function isIpOrCidr(value: string): boolean {
  const [ip, prefix, ...rest] = value.split('/');
  const version = isIP(ip);
  if (!version || rest.length) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128);
}

export type S3StorageConfig = Extract<StorageLocation, { type: 's3' }>;
export type R2StorageConfig = Extract<StorageLocation, { type: 'r2' }> & { accessKeyId: string; secretAccessKey: string };

/** The bucket of LOCALESS_STORAGE_URL, else the folder. */
export type StorageConfig = { type: 'local'; dir: string } | S3StorageConfig | Extract<StorageLocation, { type: 'gcs' }> | R2StorageConfig;

export interface AppConfig {
  port: number;
  host: string;
  /** LOCALESS_HTTP2: the server speaks unencrypted HTTP/2 only (h2c), not HTTP/1. */
  http2: boolean;
  database: { url: string } | { embedded: { dataDir: string; port: number } };
  dataDir: string;
  storage: StorageConfig;
  ffmpegPath: string | undefined;
  webhookAllowInternal: boolean;
  /** LOCALESS_WEBHOOK_LOG_DAYS: delivery logs older than this are deleted. */
  webhookLogDays: number;
  /**
   * The values of env-locked integrations only (their lock variable is set): `deepl` `{ apiKey }`, `google-translate`
   * `{ projectId, location }`, `unsplash` `{ apiKey }`.
   */
  integrationEnv: Partial<Record<IntegrationId, Record<string, string>>>;
  /** LOCALESS_TRANSLATE_PROVIDER=stub: translation echoes its input, whatever is connected. */
  translateStub: boolean;
  /** LOCALESS_TRANSLATE_PRIMARY; undefined: the UI choice, else DeepL. */
  translatePrimary: TranslatePrimary | undefined;
  unsplashApiUrl: string;
  deeplApiUrl: string | undefined;
  /** LOCALESS_SECRET_KEY; undefined: $LOCALESS_DATA_DIR/secret.key. */
  secretKey: string | undefined;
  /** LOCALESS_SECRET_KEY_PREVIOUS: keys that open values sealed before a rotation, never seal. */
  secretKeysPrevious: string[];
  uploadMaxBytes: number;
  taskWorker: boolean;
  /** Tasks this instance runs at once (a space never runs two). */
  taskConcurrency: number;
  /** LOCALESS_TEST_TEMPLATES: offer the test-only space templates (development and e2e). */
  testTemplates: boolean;
  staticDir: string | undefined;
  logLevels: LogLevel[];
  /**
   * The first admin, created on boot while the database has no users: LOCALESS_ADMIN_EMAIL / LOCALESS_ADMIN_PASSWORD,
   * each undefined for the default (`FirstAdminService`). Undefined: none is created (the CLI, tests).
   */
  firstAdmin: { email?: string; password?: string } | undefined;
  /** LOCALESS_TRUST_PROXY, as Fastify's `trustProxy`: the trusted proxy addresses, or false for none. */
  trustProxy: string[] | false;
  /** LOCALESS_PUBLIC_URL without a trailing slash. Always set when `smtp` is (the env schema requires it). */
  publicUrl: string | undefined;
  loginMessage: string;
  /** LOCALESS_INSTANCE_NAME / LOCALESS_INSTANCE_COLOR; undefined when the instance is not named. */
  instance: InstanceLabel | undefined;
  smtp: { url: string; from: string } | undefined;
}

const LOG_LEVELS: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'];

/** Integrations whose lock variable is set, with all their values from env (never mixed with the UI's). */
function integrationEnv(parsed: z.infer<typeof envSchema>): AppConfig['integrationEnv'] {
  const result: AppConfig['integrationEnv'] = {};
  if (parsed.DEEPL_API_KEY) result.deepl = { apiKey: parsed.DEEPL_API_KEY };
  if (parsed.GOOGLE_CLOUD_PROJECT) {
    result['google-translate'] = { projectId: parsed.GOOGLE_CLOUD_PROJECT, location: parsed.LOCALESS_GOOGLE_TRANSLATE_LOCATION };
  }
  if (parsed.UNSPLASH_API_KEY) result.unsplash = { apiKey: parsed.UNSPLASH_API_KEY };
  return result;
}

/** The schema has checked the URL, and that R2 has its keys. */
function storageConfig(parsed: z.infer<typeof envSchema>, dataDir: string): StorageConfig {
  if (!parsed.LOCALESS_STORAGE_URL) return { type: 'local', dir: resolve(parsed.LOCALESS_STORAGE_DIR ?? resolve(dataDir, 'storage')) };
  const bucket = parseStorageUrl(parsed.LOCALESS_STORAGE_URL) as StorageLocation;
  if (bucket.type !== 'r2') return bucket;
  return { ...bucket, accessKeyId: parsed.LOCALESS_R2_ACCESS_KEY_ID!, secretAccessKey: parsed.LOCALESS_R2_SECRET_ACCESS_KEY! };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const unknown = unknownStorageVariables(env);
  if (unknown.length) {
    throw new Error(
      `Unknown setting ${unknown.join(', ')}: storage is set with LOCALESS_STORAGE_URL (a bucket) or LOCALESS_STORAGE_DIR (a folder).`,
    );
  }
  const parsed = envSchema.parse(env);
  const dataDir = resolve(parsed.LOCALESS_DATA_DIR);
  return {
    port: parsed.PORT,
    host: parsed.HOST,
    http2: parsed.LOCALESS_HTTP2,
    database: parsed.DATABASE_URL
      ? { url: parsed.DATABASE_URL }
      : { embedded: { dataDir: resolve(dataDir, 'pgdata'), port: parsed.LOCALESS_EMBEDDED_PG_PORT } },
    dataDir,
    ffmpegPath: parsed.LOCALESS_FFMPEG_PATH,
    webhookAllowInternal: parsed.LOCALESS_WEBHOOK_ALLOW_INTERNAL,
    webhookLogDays: parsed.LOCALESS_WEBHOOK_LOG_DAYS,
    integrationEnv: integrationEnv(parsed),
    translateStub: parsed.LOCALESS_TRANSLATE_PROVIDER === 'stub',
    translatePrimary: parsed.LOCALESS_TRANSLATE_PRIMARY === 'google' ? 'google-translate' : parsed.LOCALESS_TRANSLATE_PRIMARY,
    unsplashApiUrl: parsed.LOCALESS_UNSPLASH_API_URL,
    deeplApiUrl: parsed.LOCALESS_DEEPL_API_URL,
    secretKey: parsed.LOCALESS_SECRET_KEY,
    secretKeysPrevious: parsed.LOCALESS_SECRET_KEY_PREVIOUS,
    uploadMaxBytes: parsed.LOCALESS_UPLOAD_MAX_MB * 1024 * 1024,
    taskWorker: parsed.LOCALESS_TASK_WORKER,
    taskConcurrency: parsed.LOCALESS_TASK_CONCURRENCY,
    testTemplates: parsed.LOCALESS_TEST_TEMPLATES,
    storage: storageConfig(parsed, dataDir),
    staticDir: parsed.LOCALESS_STATIC_DIR ? resolve(parsed.LOCALESS_STATIC_DIR) : undefined,
    firstAdmin: { email: parsed.LOCALESS_ADMIN_EMAIL, password: parsed.LOCALESS_ADMIN_PASSWORD },
    trustProxy: parseTrustProxy(parsed.LOCALESS_TRUST_PROXY) as string[] | false,
    publicUrl: parsed.LOCALESS_PUBLIC_URL?.replace(/\/+$/, ''),
    loginMessage: parsed.LOCALESS_LOGIN_MESSAGE,
    instance: parsed.LOCALESS_INSTANCE_NAME?.trim()
      ? { name: parsed.LOCALESS_INSTANCE_NAME.trim(), color: parsed.LOCALESS_INSTANCE_COLOR }
      : undefined,
    smtp: parsed.LOCALESS_SMTP_URL ? { url: parsed.LOCALESS_SMTP_URL, from: parsed.LOCALESS_SMTP_FROM } : undefined,
    logLevels: LOG_LEVELS.slice(0, LOG_LEVELS.indexOf(parsed.LOCALESS_LOG_LEVEL) + 1),
  };
}
