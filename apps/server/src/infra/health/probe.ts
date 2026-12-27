import { connect } from 'node:http2';

const HEALTH_PATH = '/api/health';

/** Whether the server on this machine's `port` answers its health check, asked in the protocol it speaks (LOCALESS_HTTP2). */
export async function probeHealth(port: number, http2: boolean, timeoutMs = 4000): Promise<boolean> {
  const origin = `http://127.0.0.1:${port}`;
  try {
    if (http2) return (await http2Status(origin, timeoutMs)) === 200;
    return (await fetch(origin + HEALTH_PATH, { signal: AbortSignal.timeout(timeoutMs) })).ok;
  } catch {
    return false;
  }
}

/** The answer's status; `fetch` speaks no unencrypted HTTP/2. */
function http2Status(origin: string, timeoutMs: number): Promise<number | undefined> {
  return new Promise<number | undefined>((resolve, reject) => {
    const session = connect(origin);
    const timeout = setTimeout(() => finish(() => reject(new Error('No answer in time'))), timeoutMs);
    const finish = (settle: () => void) => {
      clearTimeout(timeout);
      session.destroy();
      settle();
    };
    session.on('error', (error: Error) => finish(() => reject(error)));
    session
      .request({ ':path': HEALTH_PATH })
      .on('error', (error: Error) => finish(() => reject(error)))
      .on('response', headers => finish(() => resolve(headers[':status'])))
      .end();
  });
}
