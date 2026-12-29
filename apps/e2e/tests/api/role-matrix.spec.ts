import type { APIRequestContext, APIResponse } from '@playwright/test';

import { CSRF } from '../support/app-api';
import { type AppRoute, appRoutes } from '../support/app-routes';
import { expect, test, type TestUser, uniqueName } from '../support/fixtures';

// Every App API route × every role, read from the server's `@RequireRole` (and the role lists of `@localess/shared`), so
// a new route is covered as soon as it exists. Requests use ids that match nothing: a let-through request answers
// 400 / 404 and changes no data; the guard answers before validation. It refuses with 403 a role the route does not
// list, and with 404 "Space not found" a user without any role in the route's space.
const ROLES = ['admin', 'space_admin', 'developer', 'editor', 'viewer'] as const;
const SPACE_ROLES = ['space_admin', 'developer', 'editor', 'viewer'] as const;

/** A UUID no row has. */
const NO_ID = '01890000-0000-7000-8000-000000000000';

function urlOf(route: AppRoute, spaceId: string): string {
  return route.path.replace(/:(\w+)/g, (_, param: string) => (param === 'spaceId' ? spaceId : /^locale/.test(param) ? 'de' : NO_ID));
}

function call(client: APIRequestContext, route: AppRoute, spaceId = NO_ID) {
  const url = urlOf(route, spaceId);
  if (route.method === 'GET') return client.get(url);
  return client.fetch(url, { method: route.method, headers: CSRF, data: {} });
}

interface Principal {
  label: string;
  role: (typeof ROLES)[number] | null;
  client: APIRequestContext;
}

/** Whether the server should let this principal through (as `auth.guard.ts` decides): its role is in the route's list. */
function allowed(route: AppRoute, who: Principal): boolean {
  return who.role !== null && route.access.roles.includes(who.role);
}

/** Whether the route is one of a space: the caller's role in it decides. */
function ofSpace(route: AppRoute): boolean {
  return route.path.includes('/:spaceId');
}

/** The guard's answer to a user without a role in the space, the same as for a space that does not exist. */
async function isSpaceNotFound(response: APIResponse): Promise<boolean> {
  return response.status() === 404 && (await response.json()).message === 'Space not found';
}

async function inPool<T>(items: T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
}

test.describe('App API role matrix', () => {
  test.setTimeout(120_000);

  test('the routes are read from the server and each names known roles, admins always among them', () => {
    const routes = appRoutes();
    expect(routes.length).toBeGreaterThan(80);
    for (const route of routes) {
      expect(route.access.roles.length, route.source).toBeGreaterThan(0);
      for (const role of route.access.roles) expect(ROLES, route.source).toContain(role);
      expect(route.access.roles, route.source).toContain('admin');
    }
  });

  test('each route answers 401 without a session, 403 to a role it does not list, 404 without a role in the space, and lets the others through', async ({
    createUser,
    newClient,
  }) => {
    const routes = appRoutes();
    // One user per role, and one without a role.
    const specs: Omit<Principal, 'client'>[] = [...ROLES.map(role => ({ label: role, role })), { label: 'no role', role: null }];
    const principals: Principal[] = [];
    const anonymous = await newClient();
    await inPool(specs, 8, async spec => {
      const user: TestUser = await createUser({ role: spec.role });
      const client = await newClient();
      const login = await client.post('/api/auth/login', { headers: CSRF, data: { email: user.email, password: user.password } });
      expect(login.ok(), `sign in as ${spec.label}`).toBeTruthy();
      principals.push({ ...spec, client });
    });

    const wrong: string[] = [];
    await inPool(routes, 8, async route => {
      const name = `${route.method} ${route.path} (${route.source})`;
      const unauthenticated = await call(anonymous, route);
      if (unauthenticated.status() !== 401) wrong.push(`${name}: no session → ${unauthenticated.status()}, expected 401`);
      for (const who of principals) {
        const response = await call(who.client, route);
        const status = response.status();
        const expectAllowed = allowed(route, who);
        if (expectAllowed && (status === 401 || status === 403)) wrong.push(`${name}: ${who.label} → ${status}, expected to pass`);
        // 501: a plugin that is not configured (Unsplash without a key).
        if (expectAllowed && status >= 500 && status !== 501)
          wrong.push(`${name}: ${who.label} → ${status} for an unknown id or an empty body`);
        if (!expectAllowed && who.role === null && ofSpace(route)) {
          if (!(await isSpaceNotFound(response))) wrong.push(`${name}: ${who.label} → ${status}, expected 404 Space not found`);
        } else if (!expectAllowed && status !== 403) wrong.push(`${name}: ${who.label} → ${status}, expected 403`);
      }
    });
    expect(wrong).toEqual([]);
  });

  test('a role in one space counts in that space only: another space answers 404, a route of no space 403', async ({
    api,
    space,
    cleanup,
    createUser,
    newClient,
  }) => {
    const otherName = uniqueName('Other');
    cleanup.space(otherName);
    const other = await api.createSpace(otherName);
    // A stream never ends, so its answer can not be awaited here (the server tests cover it).
    const routes = appRoutes().filter(it => !it.path.endsWith('/events'));
    const principals: Principal[] = [];
    await inPool([...SPACE_ROLES], 4, async role => {
      const user = await createUser({ role: null, spaceMembers: [{ spaceId: space.id, role }] });
      const client = await newClient();
      const login = await client.post('/api/auth/login', { headers: CSRF, data: { email: user.email, password: user.password } });
      expect(login.ok(), `sign in as ${role} of the space`).toBeTruthy();
      principals.push({ label: `${role} of the space`, role, client });
    });

    const wrong: string[] = [];
    await inPool(routes, 8, async route => {
      const name = `${route.method} ${route.path} (${route.source})`;
      for (const who of principals) {
        const own = await call(who.client, route, space.id);
        if (!ofSpace(route)) {
          if (own.status() !== 403) wrong.push(`${name}: ${who.label} → ${own.status()}, expected 403`);
          continue;
        }
        if (!allowed(route, who)) {
          if (own.status() !== 403) wrong.push(`${name}: ${who.label} → ${own.status()}, expected 403`);
        } else if (own.status() === 401 || own.status() === 403 || (await isSpaceNotFound(own))) {
          wrong.push(`${name}: ${who.label} → ${own.status()}, expected to pass`);
        }
        const elsewhere = await call(who.client, route, other.id);
        if (!(await isSpaceNotFound(elsewhere)))
          wrong.push(`${name}: ${who.label}, in another space → ${elsewhere.status()}, expected 404 Space not found`);
      }
    });
    expect(wrong).toEqual([]);
  });
});
