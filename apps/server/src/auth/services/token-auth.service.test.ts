import { TokenType } from '@localess/shared';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChangeEvent, EventService } from '../../infra/events/event.service.js';
import type { ApiTokenRepository } from '../repositories/api-token.repository.js';
import type { ApiToken } from '../utils/api-token.js';
import { TokenAuthService } from './token-auth.service.js';

/** A space id with letters, so its case can differ from the one Postgres stores and events carry (lowercase). */
const SPACE = '0190abcd-ef01-7000-8000-00000000abcd';
const TOKEN: ApiToken = { id: '0190abcd-ef01-7000-8000-0000000000aa', type: TokenType.PUBLIC, cacheTtl: null };
const VALUE = 'pub_value';

/** The service with a repository that knows `TOKEN` until it is revoked, and an event stream the test drives. */
function setup() {
  const events = new Subject<ChangeEvent>();
  let revoked = false;
  const findByHash = vi.fn(async () => (revoked ? undefined : TOKEN));
  const service = new TokenAuthService(
    { findByHash } as unknown as ApiTokenRepository,
    { stream: () => events.asObservable() } as unknown as EventService,
  );
  service.onModuleInit();
  const revoke = (id?: string) => {
    revoked = true;
    events.next({ spaceId: SPACE, entity: 'tokens', id, op: 'deleted' });
  };
  return { service, findByHash, revoke };
}

describe('TokenAuthService.findCached', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  it('caches a lookup', async () => {
    const { service, findByHash } = setup();
    close = () => service.onModuleDestroy();
    expect(await service.findCached(SPACE, VALUE)).toEqual(TOKEN);
    expect(await service.findCached(SPACE, VALUE)).toEqual(TOKEN);
    expect(findByHash).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an uppercase', SPACE.toUpperCase()],
    ['a mixed-case', SPACE.replace('abcd', 'ABcd')],
  ])('drops a token cached through %s space id when it is revoked', async (_, spaceId) => {
    const { service, findByHash, revoke } = setup();
    close = () => service.onModuleDestroy();
    expect(await service.findCached(spaceId, VALUE)).toEqual(TOKEN);
    revoke(TOKEN.id);
    expect(await service.findCached(spaceId, VALUE)).toBeUndefined();
    expect(findByHash).toHaveBeenCalledTimes(2);
  });

  it('shares one cache entry between the spellings of a space id', async () => {
    const { service, findByHash } = setup();
    close = () => service.onModuleDestroy();
    await service.findCached(SPACE.toUpperCase(), VALUE);
    await service.findCached(SPACE, VALUE);
    expect(findByHash).toHaveBeenCalledTimes(1);
  });

  it('drops every token of the space, whatever the case, when the event names none', async () => {
    const { service, revoke } = setup();
    close = () => service.onModuleDestroy();
    await service.findCached(SPACE.toUpperCase(), VALUE);
    revoke();
    expect(await service.findCached(SPACE.toUpperCase(), VALUE)).toBeUndefined();
  });
});
