import { describe, expect, it, vi } from 'vitest';

import { poolErrorHandler } from './database.module.js';

describe('poolErrorHandler', () => {
  const logger = () => ({ warn: vi.fn(), error: vi.fn() });

  it('warns when Postgres closes an idle connection because it is stopping', () => {
    const log = logger();
    poolErrorHandler(log)(Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }));
    expect(log.warn).toHaveBeenCalledWith('Idle connection closed: terminating connection due to administrator command');
    expect(log.error).not.toHaveBeenCalled();
  });

  it('logs any other connection error as one line, not the error object with its socket', () => {
    const log = logger();
    const error = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', errno: -104, syscall: 'read', socket: { huge: true } });
    poolErrorHandler(log)(error);
    expect(log.error).toHaveBeenCalledWith('Database connection error: ECONNRESET read ECONNRESET');
    expect(log.error.mock.calls[0]).toHaveLength(1);
  });

  it('logs an error without a code by its message', () => {
    const log = logger();
    poolErrorHandler(log)(new Error('Connection terminated unexpectedly'));
    expect(log.error).toHaveBeenCalledWith('Database connection error: Connection terminated unexpectedly');
  });
});
