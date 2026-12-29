# Cloudflare: Containers and R2

> Related: [Running in the Cloud](cloud.md) (read it first: modes, limits, checks) · [Configuration](configuration.md) · [Updates & Backups](updates.md)

[Cloudflare Containers](https://developers.cloudflare.com/containers/) run behind a small Worker, which starts the
container and passes requests on. What to know before choosing it:

- **Cloudflare has no Postgres of its own.** You need one elsewhere that is reachable over the Internet, so queries take
  longer than inside one cloud. [Hyperdrive](#hyperdrive) is not a database, and can't be used.
- **A container may be stopped at any time**, for example when Cloudflare restarts a server. The next request starts it
  again, but a running import from Firebase fails.
- **Uploads are limited** to 100 MB on the Free and Pro plan ([Large files](cloud.md#large-files)).
- CPU is billed only while it is used, memory while the container runs.

You need the Workers Paid plan, Node.js, and Docker running on your machine (it builds and uploads the image).

## 1. The database and the bucket

**A Postgres 18** at a provider of your choice, for example [Neon](https://neon.com) or
[PlanetScale](https://planetscale.com). Take the address of the **direct** connection, not of the pooler (Neon's has
`-pooler` in the host name), and end it with `?sslmode=verify-full`.

If the provider pauses an idle database: Localess asks it every 30 seconds while it runs, so it pauses only once the
container has stopped.

**The bucket and its keys:**

```bash
npx wrangler login
npx wrangler r2 bucket create my-localess-files
```

Then create an R2 API token with **Object Read & Write** on this bucket, as in
[Configuration → Cloudflare R2](configuration.md#cloudflare-r2). Unlike on the other clouds, the keys are needed: the
container has no identity of its own.

### Hyperdrive

[Hyperdrive](https://developers.cloudflare.com/hyperdrive/) sounds like Cloudflare's Postgres, but it is a connection
pooler and cache in front of a Postgres or MySQL you already have. Don't put its address into `DATABASE_URL`:

- It [does not support](https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/) `LISTEN`,
  which live updates need, nor the lock that keeps two containers from migrating at the same time.
- It caches reads and does not clear them after a write, so editors would see old content.
- It is made for Workers, which would otherwise connect anew for each request. Localess keeps its connections open.

## 2. The Worker

An empty folder with three files. Cloudflare can't start an image from GitHub's registry directly, so a one-line
`Dockerfile` names it, and the deploy copies it to your account:

```dockerfile
FROM ghcr.io/localess/localess:<version>
```

`wrangler.jsonc`, with your account id and address:

```jsonc
{
  "name": "localess",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-01",
  "containers": [
    {
      "class_name": "Localess",
      "scheduling_policy": "durable_object",
      "images": { "app": { "dockerfile": "./Dockerfile" } }
    }
  ],
  "durable_objects": { "bindings": [{ "name": "LOCALESS", "class_name": "Localess" }] },
  "exports": { "Localess": { "type": "durable-object", "storage": "sqlite" } },
  // Always running. For "on request", make it an empty list: [].
  "triggers": { "crons": ["*/5 * * * *"] },
  "vars": {
    "LOCALESS_PUBLIC_URL": "https://cms.example.com",
    "LOCALESS_STORAGE_URL": "https://<account id>.r2.cloudflarestorage.com/my-localess-files"
  }
}
```

`src/index.ts`; change the `locationHint` to the [region](https://developers.cloudflare.com/durable-objects/reference/data-location/)
of your database before the first deploy:

```ts
import { DurableObject } from 'cloudflare:workers';

const PORT = 3000;
/** How long the container keeps running once nothing uses it. */
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;
const SIGTERM = 15;

/** The one Localess container: started by the first request, replaced after a deploy that changed the image. */
export class Localess extends DurableObject<Env> {
  private starting: Promise<void> | undefined;
  private monitoring: Promise<void> | undefined;

  async fetch(request: Request): Promise<Response> {
    await this.ready();
    const { protocol, host, pathname, search } = new URL(request.url);
    const forwarded = new Request(`http://localess${pathname}${search}`, request);
    // Localess believes these from a proxy on a private address: the visitor's address, HTTPS, the public host.
    forwarded.headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') ?? '');
    forwarded.headers.set('x-forwarded-proto', protocol.slice(0, -1));
    forwarded.headers.set('x-forwarded-host', host);
    forwarded.headers.delete('host');
    return this.container.getTcpPort(PORT).fetch(forwarded);
  }

  private get container(): Container {
    if (!this.ctx.container) throw new Error('No container is configured for this Durable Object');
    return this.ctx.container;
  }

  /** Requests that arrive together share one start. */
  private ready(): Promise<void> {
    this.starting ??= this.start().finally(() => (this.starting = undefined));
    return this.starting;
  }

  private async start(): Promise<void> {
    const container = this.container;
    const image = container.images.app;
    if (container.running) {
      const info = await container.inspect();
      if (info && info.image !== '' && info.image !== image) await this.stop();
    }
    if (!container.running) {
      container.start({
        image,
        instance: { vcpu: 1, memoryMib: 2048, diskMb: 6000 },
        // Postgres, R2 and webhooks are reached over the Internet.
        enableInternet: true,
        env: {
          DATABASE_URL: this.env.DATABASE_URL,
          LOCALESS_SECRET_KEY: this.env.LOCALESS_SECRET_KEY,
          LOCALESS_STORAGE_URL: this.env.LOCALESS_STORAGE_URL,
          LOCALESS_R2_ACCESS_KEY_ID: this.env.LOCALESS_R2_ACCESS_KEY_ID,
          LOCALESS_R2_SECRET_ACCESS_KEY: this.env.LOCALESS_R2_SECRET_ACCESS_KEY,
          LOCALESS_PUBLIC_URL: this.env.LOCALESS_PUBLIC_URL,
          LOCALESS_UPLOAD_MAX_MB: '95',
        },
      });
    }
    this.watch();
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    // `running` only means that a start was asked for. Migrations run before the server answers.
    for (let attempt = 0; attempt < 240; attempt++) {
      try {
        const response = await container.getTcpPort(PORT).fetch('http://localess/api/health', { signal: AbortSignal.timeout(2000) });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // Not listening yet.
      }
      await scheduler.wait(250);
    }
    throw new Error('Localess did not become ready');
  }

  /** Lets running work finish for up to 30 seconds. */
  private async stop(): Promise<void> {
    this.container.signal(SIGTERM);
    await Promise.race([this.container.monitor().catch(() => undefined), scheduler.wait(30_000)]);
    if (this.container.running) await this.container.destroy();
  }

  private watch(): void {
    if (this.monitoring) return;
    this.monitoring = this.container
      .monitor()
      .catch((error: unknown) => console.error('Localess stopped:', error))
      .finally(() => (this.monitoring = undefined));
    this.ctx.waitUntil(this.monitoring);
  }
}

/** One name, so one container. The hint places it near the database, and counts only the first time it is used. */
const localess = (env: Env) => env.LOCALESS.getByName('localess', { locationHint: 'weur' });

export default {
  fetch: (request, env) => localess(env).fetch(request),
  // Always running: the cron trigger calls this every 5 minutes, before INACTIVITY_TIMEOUT_MS stops the container.
  scheduled: async (_event, env) => {
    const response = await localess(env).fetch('https://localess/api/health');
    await response.body?.cancel();
  },
} satisfies ExportedHandler<Env>;
```

Every other [setting](configuration.md) goes into `env` the same way.

## 3. Deploy

The secrets first (each command asks for the value), then the Worker:

```bash
npm init -y && npm install --save-dev wrangler
npx wrangler secret put DATABASE_URL
npx wrangler secret put LOCALESS_SECRET_KEY              # openssl rand -hex 32; keep a copy outside Cloudflare
npx wrangler secret put LOCALESS_R2_ACCESS_KEY_ID
npx wrangler secret put LOCALESS_R2_SECRET_ACCESS_KEY
npx wrangler deploy
```

After the first deploy it takes several minutes until the container can start. Give the Worker your domain in the
dashboard (Workers → localess → Settings → Domains & Routes), then
[check the installation](cloud.md#check-the-installation). The first administrator's password is in the container's log
(dashboard → Containers).

To try it on your machine first, put the secrets into a `.dev.vars` file (`NAME="value"` per line) and run
`npx wrangler dev`. Test uploads over 1 MB in a browser, or with `curl -H 'Expect:'`: curl's own `Expect` header makes
them fail there.

## Always running, or on request

The `triggers` in `wrangler.jsonc` decide:

| Mode | `crons` | What happens |
|------|---------|--------------|
| Always running | `["*/5 * * * *"]` | The Worker calls Localess every 5 minutes, which keeps the container up and starts it again after a stop |
| On request | `[]` | The container stops about 10 minutes after the last request (`INACTIVITY_TIMEOUT_MS`), and the next one starts it |

Change it and deploy again to switch. Cloudflare has no setting for an instance that is always up: with the trigger, a
stopped container is back within 5 minutes, or at the next request.

Keep the single name `'localess'` in the Worker: each other name would start another container.

## Operating

**Upgrade.** [Back up](updates.md#backups) first, change the version in the `Dockerfile` and run `npx wrangler deploy`.
The Worker replaces the container at the next request: it lets running work finish for up to 30 seconds and starts the
new version. Localess does not answer in between.

**A changed secret or setting** reaches the container when it next starts, not at once. The simplest way to have it start
now is to stop the instance in the dashboard (Containers).
