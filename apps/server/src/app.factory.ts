import fastifyCompress from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import { REQUEST_MAX_BYTES } from '@localess/shared';
import { HttpException, HttpStatus, Logger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from './app.module.js';
import { AppConfig } from './infra/config/config.js';
import { DATABASE, type Database } from './infra/database/database.module.js';
import { releaseShutdownSignals } from './infra/database/embedded-postgres.js';
import { registerIdleClose } from './infra/http/idle-close.js';
import { registerResponseHeaders } from './infra/http/response-headers.js';
import { registerCdnCors } from './infra/http/v1/cdn-cors.js';
import { SpaFallbackFilter } from './infra/static/spa-fallback.filter.js';
import { registerStaticSite } from './infra/static/static-site.js';
import { registerSpaceIdResolution, SpaceIdResolver } from './shared/http/space-id.js';

export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(config),
    new FastifyAdapter({
      // Only the proxies LOCALESS_TRUST_PROXY lists: X-Forwarded-* from anyone else is ignored.
      trustProxy: config.trustProxy,
      // A schema push carries a whole space's schemas in one body, a translation import a whole locale.
      bodyLimit: REQUEST_MAX_BYTES,
      ...(config.http2 ? { http2: true as const } : {}),
    }),
    {
      logger: config.logLevels,
      // JSON parsing is configured below on Fastify directly (empty bodies allowed).
      bodyParser: false,
    },
  );
  app.enableShutdownHooks();
  // Postgres (when embedded) stops last, after the services, not in parallel with them.
  releaseShutdownSignals();
  const fastify = app.getHttpAdapter().getInstance();
  // Body-less actions (publish, overview, regenerate…) are often sent with `Content-Type: application/json`
  // and no body, which Fastify rejects with 400. Treat an empty body as none; everything else keeps
  // Fastify's own parser (with its prototype-poisoning protection).
  const parseJson = fastify.getDefaultJsonParser('error', 'error');
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') return done(null, undefined);
    return parseJson(request, body as string, done);
  });
  registerIdleClose(fastify);
  await app.register(fastifyCookie);
  registerSpaceIdResolution(fastify, new SpaceIdResolver(app.get<Database>(DATABASE)));
  // `Access-Control-Allow-Origin: *` on the CDN API, the same for every origin (see registerCdnCors); no CORS elsewhere.
  registerCdnCors(fastify);
  // The release and its build time; HSTS over HTTPS; `no-store` on the Management API and on the session API (/api/app,
  // /api/auth, /api/config).
  registerResponseHeaders(fastify);
  // Asset uploads: one file per request, streamed to storage.
  await app.register(fastifyMultipart, { limits: { files: 1, fileSize: config.uploadMaxBytes, fields: 20, fieldSize: 64 * 1024 } });
  // Validates every `@Body` / `@Query` / `@Param` that declares `{ schema: zX }` (the module's models/) and hands the
  // handler the parsed value; a refused one is a 400 whose `message` lists `"path: issue"`. Parameters without a
  // schema pass through.
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  // gzip for compressible content types over 1 KB (JSON, SVG); images and videos are left alone.
  await app.register(fastifyCompress, { encodings: ['gzip', 'deflate'], threshold: 1024 });
  // Opt-in per route via `@RouteConfig({ rateLimit })` (login).
  await app.register(fastifyRateLimit, {
    global: false,
    // Thrown as an HttpException so Nest answers 429 instead of wrapping a plain Error into a 500.
    errorResponseBuilder: (_request, context) =>
      new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, error: 'Too Many Requests', message: `Rate limit exceeded, retry in ${context.after}` },
        HttpStatus.TOO_MANY_REQUESTS,
      ),
  });
  if (config.staticDir) {
    await registerStaticSite(app.getHttpAdapter().getInstance(), config.staticDir);
    app.useGlobalFilters(new SpaFallbackFilter(config.staticDir));
  } else {
    Logger.warn('LOCALESS_STATIC_DIR is empty, serving the API only', 'Bootstrap');
  }
  return app;
}
