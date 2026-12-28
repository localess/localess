import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AppUpdateService } from '@core/services/app-update.service';
import { NotificationService } from '@core/services/notification.service';
import { vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { AppErrorHandler } from './app-error-handler.service';

describe('AppErrorHandler', () => {
  const originalProduction = environment.production;

  afterEach(() => {
    vi.clearAllMocks();
    environment.production = originalProduction;
  });

  function setup() {
    const error = vi.fn();
    const ask = vi.fn();
    TestBed.configureTestingModule({
      providers: [AppErrorHandler, { provide: NotificationService, useValue: { error } }, { provide: AppUpdateService, useValue: { ask } }],
    });
    return { handler: TestBed.inject(AppErrorHandler), error, ask };
  }

  it.each(['Failed to fetch dynamically imported module: /chunk.js', 'error loading dynamically imported module foo'])(
    'asks to reload when a bundle is gone, and does not notify or rethrow: %s',
    message => {
      const { handler, error, ask } = setup();
      const superHandleError = vi.spyOn(ErrorHandler.prototype, 'handleError').mockImplementation(() => undefined);

      handler.handleError(new Error(message));

      expect(ask).toHaveBeenCalledOnce();
      expect(error).not.toHaveBeenCalled();
      expect(superHandleError).not.toHaveBeenCalled();
      superHandleError.mockRestore();
    },
  );

  it('notifies with a plain message in production and forwards to the base handler', () => {
    environment.production = true;
    const { handler, error } = setup();
    const superHandleError = vi.spyOn(ErrorHandler.prototype, 'handleError').mockImplementation(() => undefined);
    const genericError = new Error('boom');

    handler.handleError(genericError);

    expect(error).toHaveBeenCalledWith('An error occurred.');
    expect(superHandleError).toHaveBeenCalledWith(genericError);
    superHandleError.mockRestore();
  });

  it('appends a console hint to the message outside production', () => {
    environment.production = false;
    const { handler, error } = setup();
    vi.spyOn(ErrorHandler.prototype, 'handleError').mockImplementation(() => undefined);

    handler.handleError(new Error('boom'));

    expect(error).toHaveBeenCalledWith('An error occurred. See console for details.');
  });
});
