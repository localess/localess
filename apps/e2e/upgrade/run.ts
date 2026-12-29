// The upgrade test: an installation of an older release, filled with data, is started again with the image under test. Everything it
// answers must stay as it was, except what changes.ts names. Then the smoke tests run on it. See README.md, "Upgrade test".
//
//   node upgrade/run.ts [--from latest|5.0.0] [--image localess:upgrade] [--no-smoke]
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { Webhook } from 'standardwebhooks';

import { ADMIN } from '../tests/support/env.ts';
import { sort } from './changes.ts';
import { Client } from './client.ts';
import { type Difference, differences } from './compare.ts';
import { fill, type Filled } from './fill.ts';
import { record } from './record.ts';
import { releases } from './versions.ts';

const { values: options } = parseArgs({
  options: {
    from: { type: 'string', default: 'latest' },
    image: { type: 'string', default: 'localess:upgrade' },
    'no-smoke': { type: 'boolean', default: false },
  },
});

const root = resolve(import.meta.dirname, '../../..');
const { version: current } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string };
const port = Number(process.env['E2E_UPGRADE_PORT'] ?? 3120);
const base = `http://localhost:${port}`;
const name = `localess-upgrade-${port}`;

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const quietly = (...args: string[]) => spawnSync('docker', args, { stdio: 'ignore' });
const log = (text: string) => console.log(`[upgrade] ${text}`);

/** The release to start from, its image pulled. A release tagged a moment ago may have no image yet: then the one before it. */
function pull(from: string): string {
  const candidates = from === 'latest' ? releases(current) : [from];
  for (const version of candidates) {
    const { status, stderr } = spawnSync('docker', ['pull', '-q', image(version)], { encoding: 'utf8' });
    if (status === 0) return version;
    if (from !== 'latest' || !/not found|manifest unknown/i.test(stderr)) throw new Error(`docker pull ${image(version)}: ${stderr}`);
    log(`${version} has no image yet`);
  }
  throw new Error(`No release before ${current} (git tags v*: a checkout without them?)`);
}

const image = (version: string) => `ghcr.io/localess/localess:${version}`;

/** Starts an image on the installation's data, with the settings the smoke tests need (tests/support/env.ts). */
async function start(imageName: string, extra: Record<string, unknown> = {}): Promise<void> {
  const env = {
    PORT: port,
    HOST: '127.0.0.1',
    LOCALESS_EMBEDDED_PG_PORT: Number(process.env['E2E_UPGRADE_PG_PORT'] ?? 5546),
    LOCALESS_ADMIN_EMAIL: ADMIN.email,
    LOCALESS_ADMIN_PASSWORD: ADMIN.initialPassword,
    LOCALESS_LOGIN_RATE_LIMIT: 10_000,
    LOCALESS_WEBHOOK_ALLOW_INTERNAL: true,
    LOCALESS_LOG_LEVEL: 'warn',
    ...extra,
  };
  docker(
    ...['run', '-d', '--name', name, '--network', 'host', '-v', `${name}:/data`],
    ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${String(value)}`]),
    imageName,
  );
  for (let i = 0; i < 240; i++) {
    if (docker('inspect', '-f', '{{.State.Running}}', name) !== 'true') throw new Error(`${imageName} stopped while starting`);
    if (
      await fetch(`${base}/api/health`).then(
        it => it.ok,
        () => false,
      )
    )
      return;
    await sleep(500);
  }
  throw new Error(`${imageName} does not answer`);
}

/** As an upgrade does it: the old container ends in order, the data stays. */
function stop(): void {
  docker('stop', '-t', '60', name);
  docker('rm', name);
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

async function until(what: string, condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await condition()) return;
    await sleep(200);
  }
  throw new Error(`Waited 30 s for ${what}`);
}

/** Receives the webhooks, as a customer's site does. */
async function receiver() {
  const requests: { headers: IncomingHttpHeaders; body: string }[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk as Buffer));
    request.on('end', () => {
      requests.push({ headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
      response.end('ok');
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return { requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, close: () => server.close() };
}

const show = (value: unknown) => {
  const text = JSON.stringify(value) ?? 'nothing';
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};
const tell = ({ path, kind, before, after }: Difference) =>
  `${path}: ${kind === 'changed' ? `${show(before)} → ${show(after)}` : `${kind} ${show(kind === 'missing' ? before : after)}`}`;

/** Every publish has its webhook delivered and logged: nothing in the old release writes any more. */
async function settled(admin: Client, filled: Filled): Promise<void> {
  const space = `/api/app/spaces/${filled.spaces.fields}`;
  const [signed] = (await admin.all<{ id: string; name: string }>(`${space}/webhooks`)).filter(it => it.name === 'Signed');
  await until(
    `${filled.deliveries} webhook deliveries`,
    async () => (await admin.all(`${space}/webhooks/${signed.id}/logs`)).length === filled.deliveries,
  );
}

/** After the upgrade the data can be changed and published, and the webhook still has its secret and header. */
async function publishAgain(admin: Client, filled: Filled, hooks: Awaited<ReturnType<typeof receiver>>): Promise<void> {
  const space = `/api/app/spaces/${filled.spaces.fields}`;
  const contents = await admin.all<{ id: string; name: string; schema: string }>(`${space}/contents?deep=true`);
  const item = contents.find(it => it.name === 'Changed')!;
  hooks.requests.length = 0;
  await admin.send('POST', `${space}/contents/${item.id}/publish`);
  await until('the webhook of a publish (can its secret still be read?)', () => hooks.requests.length > 0);
  const [{ headers, body }] = hooks.requests;
  new Webhook(filled.webhookSecret).verify(body, headers as Record<string, string>);
  if (headers['x-upgrade'] !== 'kept') throw new Error(`The webhook's header is ${String(headers['x-upgrade'])}`);

  const answer = await admin.answer(`/api/cdn/v1/spaces/${filled.spaces.fields}/contents/${item.id}?token=${filled.tokens.public}`);
  const title = (answer.body as { data?: { title?: string } }).data?.title;
  if (title !== 'Changed since') throw new Error(`The CDN delivers "${title}" after the publish`);
}

async function main(): Promise<void> {
  const from = pull(options.from);
  const newClient = () => new Client(base);
  const admin = newClient();
  const hooks = await receiver();
  try {
    log(`${from}: starting and filling it`);
    await start(image(from), { LOCALESS_TEST_TEMPLATES: true });
    const filled = await fill(admin, from, hooks.url, newClient);
    await settled(admin, filled);
    const before = await record(admin, filled, newClient);
    stop();

    log(`${from} → ${options.image}`);
    await start(options.image);
    const after = await record(admin, filled, newClient);
    const { expected, unexpected, unseen } = sort(differences(before, after), from);
    for (const [why, found = []] of Object.entries(Object.groupBy(expected, it => it.why))) {
      log(`on purpose, ${why}: ${found.map(it => it.path).join(', ')}`);
    }
    if (unexpected.length || unseen.length) {
      throw new Error(
        [
          `${unexpected.length} differences after the upgrade from ${from}. One made on purpose goes into upgrade/changes.ts and the upgrade notes.`,
          ...unexpected.slice(0, 50).map(it => `  ✗ ${tell(it)}`),
          ...unseen.map(it => `  ✗ In upgrade/changes.ts, but it did not happen: ${it.why}`),
        ].join('\n'),
      );
    }
    await publishAgain(admin, filled, hooks);
    log(`${from}: nothing else changed`);

    if (!options['no-smoke']) {
      const { status } = spawnSync('pnpm', ['--filter', '@localess/e2e', 'test:smoke'], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, E2E_BASE_URL: base },
      });
      if (status !== 0) throw new Error(`The smoke tests fail on the installation upgraded from ${from}`);
    }
  } catch (error) {
    const { stdout, stderr } = spawnSync('docker', ['logs', '--tail', '80', name], { encoding: 'utf8' });
    console.error(`${stdout ?? ''}${stderr ?? ''}\n[upgrade] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    hooks.close();
    cleanUp();
  }
}

function cleanUp(): void {
  quietly('rm', '-f', name);
  quietly('volume', 'rm', '-f', name);
}

cleanUp();
await main();
