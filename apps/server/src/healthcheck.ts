import { probeHealth } from './infra/health/probe.js';

// The image's HEALTHCHECK: reads the two settings it needs itself, so a check every 30 s doesn't load the application.
const healthy = await probeHealth(Number(process.env['PORT'] || 3000), process.env['LOCALESS_HTTP2'] === 'true');
process.exit(healthy ? 0 : 1);
