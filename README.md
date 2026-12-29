<br/>
<br/>
<img src="docs/img/logo-adaptive.svg" alt="logo">
<br/>
<br/>

----

![GitHub](https://img.shields.io/github/license/localess/localess?style=for-the-badge)
![GitHub Sponsors](https://img.shields.io/github/sponsors/Lessify?style=for-the-badge)
![GitHub Repo stars](https://img.shields.io/github/stars/localess/localess?style=for-the-badge)

[![Twitter URL](https://img.shields.io/twitter/url?label=Share%20on%20Twitter&style=for-the-badge&url=https%3A%2F%2Fgithub.com%2Flocaless%2Flocaless)](https://twitter.com/intent/tweet?text=Easy%20way%20to%20manage%20your%20app%20localisation&url=https://github.com/localess/localess&hashtags=i18n,internationalization,localization)
![Twitter Follow](https://img.shields.io/twitter/follow/Lessifyio?style=for-the-badge)

**Localess** is a powerful translation management tool and content management system built with **Angular** and **NestJS**, backed by **PostgreSQL**.
With **Localess**, you can easily manage and translate your website or app content into multiple languages, and it uses machine translation (DeepL or Google Cloud Translation) to translate faster.
The user-friendly interface makes it easy to navigate, and because it is a single self-hosted service, your content stays on infrastructure you control.
Whether you're a developer looking to expand your app's reach or a business owner looking to expand your online presence in new markets,
**Localess** is the perfect solution for your localization needs.

**Facts**

- It is **Free** forever, you or your company doesn't need to pay.
- It is **Open Source** Software, you also can contribute with code and feedback.
- It is **self-hosted**: one Docker container (plus Postgres, if you want one) — you pay only for the server you run it on.

## Translations
![Localess Translation](docs/img/translation-animation.webp)

## Content
![Localess Content](docs/img/content-animation.webp)

## Supporting Localess & Lessify Project

**Lessify** is an innovative software company focused on open-source technology and simplifying software for users.
With a commitment to transparency and collaboration, Lessify is dedicated to creating user-friendly software accessible to everyone.

**Localess** is part of the **Lessify Project**, is an open source project with its ongoing development made possible entirely by the support of Sponsors.

Our mission is to create software that's accessible, reliable, and easy to use.
By being sponsored on GitHub, we can focus on improving our projects and building a stronger community.
With your support, we can cover expenses such as hosting, development costs, and more while providing exclusive updates, features, and benefits.

Thank you for considering sponsoring us on GitHub!

## Key Features

- Translation Management Tool :
  - Edit your localisation content in real time.
  - Translate with machine translation (DeepL or Google Cloud Translation).
  - No application build required anymore.
- Content Management System :
  - Define shape of your content data with Schematics.
  - Define Validation for quality data.
  - Create hierarchical content.
- Low code platform.
- Publish your changes with instant application.
- CDN-ready public API (versioned URLs and `Cache-Control` headers, so any CDN or caching proxy can serve it).
- Import and export a language of your translations as JSON; keep schemas and translations in your repository with the CLI.
- User Management with roles; email + password sign-in.
- Integration via API with any kind of application and language.

## Getting Started

Localess ships as a Docker image, `ghcr.io/localess/localess` (linux/amd64 and linux/arm64). Run it with Docker
Compose (Localess + Postgres), no clone needed:

```bash
mkdir localess && cd localess
curl -fsSLO https://raw.githubusercontent.com/localess/localess/v5.2.0/docker-compose.yml
# set LOCALESS_PUBLIC_URL in docker-compose.yml
docker compose up -d
docker compose logs localess                 # the first admin's email and generated password
```

Or as a single container with an embedded database:

```bash
docker run -d --name localess -p 3000:3000 -v localess-data:/data ghcr.io/localess/localess:5.2.0
docker logs localess                         # the first admin's email and generated password
```

Then open http://localhost:3000, sign in with the email and password from the log (also in
`/data/initial-admin-password`), and choose a new password: Localess asks for one at the first sign-in. See
[The first administrator](docs/deployment/overview.md#the-first-administrator).

Image tags, upgrades and building the image from source: [Running with Docker](docs/deployment/docker.md) and
[Updates, Backups and Rollback](docs/deployment/updates.md).

### Local development

Requires Node.js 24 and pnpm 12 (pnpm switches itself to the version pinned by `packageManager`; Corepack can't launch pnpm 12).

```bash
npm install -g pnpm                                                                       # once
pnpm install                                                                              # every workspace (apps/*, packages/*)
pnpm dev                                                                                  # API on :3000 (embedded Postgres) + UI on http://localhost:4200
```

`pnpm dev` runs the server and the Angular dev server in one terminal. The UI reloads on change; the server restarts
on change (SWC, about 3 s) while `tsc` type-checks alongside and prints errors under `dev:types`. Local data
(database and uploaded files) goes to `.data` in the repo root; delete it to start from scratch. Put local settings
in `apps/server/.env` (gitignored), e.g. `LOCALESS_ADMIN_EMAIL` and `LOCALESS_ADMIN_PASSWORD` for the admin created on
the first run (without them: `admin@localess.local` with a generated password, in the log and in
`.data/initial-admin-password`); it changes the password at the first sign-in.

### Repository layout

A pnpm workspace; every command runs from the root (see `package.json` scripts).

| Path | Package | What lives there |
|---|---|---|
| [`apps/web`](apps/web/README.md) | `@localess/web` | Angular admin UI (`core/` app-wide state and API, `shared/` reusable UI, `features/` lazy routes) |
| [`apps/server`](apps/server/README.md) | `@localess/server` | NestJS server: App API, CDN and Management API, auth, tasks, CLI; Drizzle migrations in `apps/server/drizzle` |
| [`apps/e2e`](apps/e2e/README.md) | `@localess/e2e` | Playwright end-to-end tests: `pnpm e2e` builds the app and the server and runs them on a fresh database |
| [`packages/shared`](packages/shared/README.md) | `@localess/shared` | Domain contract used by both apps: models, enums, roles, locales, zod validators |
| [`packages/ui`](packages/ui/README.md) | `@localess/ui` | Spartan/Helm UI components (source), imported as `@spartan-ng/helm/*` |
| [`packages/visual-editor-sync`](packages/visual-editor-sync/README.md) | `@localess/visual-editor-sync` | `sync-v1.js`, loaded by customer sites inside the Visual Editor |
| [`tools`](tools/README.md) | – | Version and image tag scripts, locale flag generator, third-party OpenAPI specs |
| [`docs`](docs) | – | Architecture, API, deployment and feature documentation |

## Documentation

1. [Overview & domain concepts](docs/concepts.md)
2. [Integration (CDN & Management API)](docs/v1-api.md)
3. Self-hosting:
   - [Deployment overview](docs/deployment/overview.md)
   - [Docker & Docker Compose](docs/deployment/docker.md)
   - [Running in the cloud](docs/deployment/cloud.md): [Google Cloud](docs/deployment/google-cloud.md), [AWS](docs/deployment/aws.md), [Cloudflare](docs/deployment/cloudflare.md)
   - [Configuration](docs/deployment/configuration.md) (all environment variables)
   - [Running in production](docs/deployment/production.md) (TLS, CDN, scaling)
   - [Updates, backups and rollback](docs/deployment/updates.md)
   - [Health check](docs/deployment/check.md)
   - [Migrating from a Firebase install](docs/deployment/migrate-from-firebase.md)

## How it works

**Localess** is one Node.js service: it serves the admin UI, the public API and runs background tasks.
Data lives in PostgreSQL (external, or embedded in the container) and uploaded files on disk or in a bucket
(AWS S3, Google Cloud Storage, Cloudflare R2).

```mermaid
flowchart LR
  subgraph Your infrastructure
    direction LR
    cdn["CDN / caching proxy<br/>(optional, recommended)"]
    proxy["Reverse proxy<br/>(TLS)"]
    subgraph Localess["Localess server (Node.js)"]
      direction LR
      ui["Admin UI"]
      api["CDN API<br/>/api/cdn/v1"]
      app["App API + Auth<br/>/api/app, /api/auth"]
      worker["Task worker<br/>(imports, Translate Locale)"]
    end
    postgres[("PostgreSQL")]
    files[("File storage")]
    cdn --> proxy
    proxy --> Localess
    Localess --> postgres
    Localess --> files
  end
  subgraph Global Internet
    adminUI["Localess Admin UI<br/>(Browser)"]
    mobileApp["Mobile App<br/>(iOS, Android)"]
    webApp["Web App<br/>(Browser)"]
    serverApp["Server App<br/>(NodeJS, Java/Kotlin, <br/>Python, Rust, Go)"]
  end
  adminUI -->|Manage Data| proxy
  mobileApp -->|Access Data via API| cdn
  webApp -->|Access Data via API| cdn
  serverApp -->|Access Data via API| cdn
```

The admin UI talks to the server over a session-authenticated API and receives live updates via Server-Sent Events.
Published content and translations are served by the public API with versioned URLs and `Cache-Control` headers,
so a CDN in front of it answers most requests without reaching the server.

[//]: # 'netstat -aon | findstr 4000'
[//]: # 'taskkill /PID <PID> /F'
[//]: # 'docker build --tag=buildme .'
[//]: # 'git commit --amend --reset-author'
[//]: # 'git rebase -i main~4 main'
[//]: # 'git push origin +main'
[//]: # 'git rebase -i develop~4 develop'
[//]: # 'git push origin +develop'
