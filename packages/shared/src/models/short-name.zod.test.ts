import { describe, expect, it } from 'vitest';

import { zSpaceCreate, zSpaceEnvironmentCreate, zSpaceTokenCreate, zSpaceTokenUpdate, zSpaceUpdate } from './space.zod.js';
import { TokenType } from './token.model.js';
import { zWebhookCreate, zWebhookUpdate } from './webhook.zod.js';

const webhook = { url: 'https://example.com', events: ['content.published'], signed: false };
const requests = {
  'a new space': (name: string) => zSpaceCreate.safeParse({ name }),
  'a renamed space': (name: string) => zSpaceUpdate.safeParse({ name }),
  'an environment': (name: string) => zSpaceEnvironmentCreate.safeParse({ name, url: 'https://example.com' }),
  'a new token': (name: string) => zSpaceTokenCreate.safeParse({ name, type: TokenType.PUBLIC }),
  'a changed token': (name: string) => zSpaceTokenUpdate.safeParse({ name }),
  'a new webhook': (name: string) => zWebhookCreate.safeParse({ ...webhook, name }),
  'a changed webhook': (name: string) => zWebhookUpdate.safeParse({ url: webhook.url, events: webhook.events, name }),
};

describe('the name of a space, environment, token or webhook', () => {
  it.each(Object.entries(requests))('%s takes 2-50 characters, spaces around removed', (_, parse) => {
    for (const name of ['QA', 'n'.repeat(50)]) expect(parse(name).success).toBe(true);
    expect(parse(` ${'n'.repeat(50)} `).data).toMatchObject({ name: 'n'.repeat(50) });
    for (const name of ['', ' ', 'Q', ' Q ', 'n'.repeat(51)]) expect(parse(name).error?.issues.map(it => it.path)).toEqual([['name']]);
  });
});
