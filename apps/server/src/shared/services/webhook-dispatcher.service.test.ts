import { WebhookEvent } from '@localess/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../../infra/config/config.js';
import type { SecretBox } from '../../infra/secrets/secret-box.js';
import type { WebhookDeliveryRepository } from '../repositories/webhook-delivery.repository.js';
import { WebhookDispatcher } from './webhook-dispatcher.service.js';

describe('WebhookDispatcher.dispatchLater', () => {
  const findTargets = vi.fn(() => Promise.resolve([]));
  let dispatcher: WebhookDispatcher;

  beforeEach(() => {
    vi.useFakeTimers();
    findTargets.mockClear();
    dispatcher = new WebhookDispatcher(loadConfig({}), { findTargets } as unknown as WebhookDeliveryRepository, {} as SecretBox);
  });
  afterEach(() => vi.useRealTimers());

  it('sends one event for a series of changes, ten seconds after the last, per space', () => {
    for (let i = 0; i < 5; i++) {
      dispatcher.dispatchLater('s1', WebhookEvent.TRANSLATION_CHANGED);
      vi.advanceTimersByTime(4_000);
    }
    dispatcher.dispatchLater('s2', WebhookEvent.TRANSLATION_CHANGED);
    expect(findTargets).not.toHaveBeenCalled();
    vi.advanceTimersByTime(6_000);
    expect(findTargets.mock.calls).toEqual([['s1', WebhookEvent.TRANSLATION_CHANGED]]);
    vi.advanceTimersByTime(60_000);
    expect(findTargets).toHaveBeenCalledTimes(2);
  });

  it('sends what waits at shutdown, once', async () => {
    dispatcher.dispatchLater('s1', WebhookEvent.TRANSLATION_CHANGED);
    await dispatcher.onApplicationShutdown();
    vi.advanceTimersByTime(60_000);
    expect(findTargets).toHaveBeenCalledTimes(1);
  });
});
