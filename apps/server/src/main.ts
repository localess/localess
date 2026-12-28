import 'reflect-metadata';

import { Logger } from '@nestjs/common';

import { createApp } from './app.factory.js';
import { loadConfig } from './infra/config/config.js';
import { reportStorage } from './infra/storage/report-storage.js';
import { STORAGE_DRIVER, type StorageDriver } from './infra/storage/storage.driver.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  // Applies before the Nest app exists, e.g. to embedded Postgres start-up.
  Logger.overrideLogger(config.logLevels);
  const app = await createApp(config);
  await app.listen(config.port, config.host);
  const only = config.http2 ? ' (HTTP/2 only: LOCALESS_HTTP2)' : '';
  Logger.log(`Localess listening on http://${config.host}:${config.port}${only}`, 'Bootstrap');
  await reportStorage(app.get<StorageDriver>(STORAGE_DRIVER));
}

void bootstrap();
