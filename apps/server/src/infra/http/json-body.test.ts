import { REQUEST_MAX_VALUES } from '@localess/shared';
import fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hasMoreValuesThan, registerJsonBody } from './json-body.js';

describe('hasMoreValuesThan', () => {
  it.each([
    ['a list', [1, 'a', null], 4],
    ['an object', { a: 1, b: undefined }, 3],
    ['nested ones', { a: [{ b: 1 }, {}], c: 'x' }, 6],
  ])('counts %s', (_, body, values) => {
    expect(hasMoreValuesThan(body, values)).toBe(false);
    expect(hasMoreValuesThan(body, values - 1)).toBe(true);
  });

  it.each([['a'], [null], [undefined], [[]], [{}]])('counts %j as one', body => {
    expect(hasMoreValuesThan(body, 1)).toBe(false);
  });

  it('reads any depth', () => {
    let body: unknown = 1;
    for (let i = 0; i < 50_000; i++) body = [body];
    expect(hasMoreValuesThan(body, 50_001)).toBe(false);
    expect(hasMoreValuesThan(body, 50_000)).toBe(true);
  });
});

describe('registerJsonBody', () => {
  let app: FastifyInstance;

  beforeAll(() => {
    app = fastify();
    registerJsonBody(app);
    app.post('/', request => Promise.resolve({ body: request.body === undefined ? 'none' : typeof request.body }));
  });

  afterAll(() => app.close());

  const post = (payload: string) => app.inject({ method: 'POST', url: '/', headers: { 'content-type': 'application/json' }, payload });
  const list = (length: number) => JSON.stringify(Array.from({ length }, () => 1));

  it('takes no body, and as many values as allowed', async () => {
    expect((await post('')).json()).toEqual({ body: 'none' });
    expect((await post('{"a":1}')).json()).toEqual({ body: 'object' });
    // The list itself is one.
    expect((await post(list(REQUEST_MAX_VALUES - 1))).statusCode).toBe(200);
  });

  it('refuses one value more, broken JSON and a polluted prototype', async () => {
    expect((await post(list(REQUEST_MAX_VALUES))).statusCode).toBe(413);
    expect((await post('{"a":')).statusCode).toBe(400);
    expect((await post('{"__proto__":{"a":1}}')).statusCode).toBe(400);
  });
});
