import { REQUEST_MAX_VALUES } from '@localess/shared';
import { PayloadTooLargeException } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';

/** Whether `body` holds more than `max` values: every text, number, list and object in it counts as one. Stops as soon as it knows. */
export function hasMoreValuesThan(body: unknown, max: number): boolean {
  let count = 1;
  const open: unknown[] = [body];
  while (open.length) {
    const value = open.pop();
    if (typeof value !== 'object' || value === null) continue;
    const children: unknown[] = Array.isArray(value) ? value : Object.values(value);
    count += children.length;
    if (count > max) return true;
    for (const child of children) open.push(child);
  }
  return false;
}

/**
 * How JSON bodies are read, on every route: Fastify's own parser (with its prototype-poisoning protection), and
 *
 * - an empty body is none: body-less actions (publish, overview, regenerate…) are often sent with
 *   `Content-Type: application/json`, which Fastify rejects with 400;
 * - a body of more than `REQUEST_MAX_VALUES` values is a 413, before anything validates it.
 */
export function registerJsonBody(fastify: FastifyInstance): void {
  const parseJson = fastify.getDefaultJsonParser('error', 'error');
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') return done(null, undefined);
    return parseJson(request, body as string, (error, parsed) => {
      if (!error && hasMoreValuesThan(parsed, REQUEST_MAX_VALUES)) {
        return done(new PayloadTooLargeException(`The request holds more than ${REQUEST_MAX_VALUES.toLocaleString('en')} values`));
      }
      return done(error, parsed);
    });
  });
}
