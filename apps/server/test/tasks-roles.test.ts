import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { tasks } from '../src/infra/database/schema.js';
import { S1 } from './ids.js';
import { api, createTestApp, insertSpace, TestApp, userWithAccess } from './test-app.js';

const en = { id: 'en', name: 'English' };
const base = `/api/app/spaces/${S1}/tasks`;

describe('app API: tasks, for the roles that may start one', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let developer: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  let spaceAdmin: ReturnType<typeof api>;
  /** A viewer in all spaces, a developer in this one. */
  let member: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;
  const importTask = newUuid();

  beforeAll(async () => {
    // The worker is off: the tasks stay as inserted.
    t = await createTestApp({ LOCALESS_TASK_WORKER: 'false' });
    await insertSpace(t.db, { id: S1, name: 'S', locales: [en, { id: 'de', name: 'German' }], defaultLocale: en });
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    developer = api(t, await userWithAccess(t, 'developer@example.com', { role: 'developer' }));
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
    spaceAdmin = api(t, await userWithAccess(t, 'space-admin@example.com', { role: 'space_admin' }));
    const spaceMembers = [{ spaceId: S1, role: 'developer' as const }];
    member = api(t, await userWithAccess(t, 'member@example.com', { role: 'viewer', spaceMembers }));
    viewer = api(t, await userWithAccess(t, 'viewer@example.com', { role: 'viewer' }));
    await t.db.insert(tasks).values([
      {
        id: importTask,
        spaceId: S1,
        kind: 'translation_import',
        status: 'finished',
        params: { type: 'translation-json-flat', locale: 'de' },
        createdAt: new Date('2026-01-01'),
      },
    ]);
  });

  afterAll(() => t?.close());

  const kinds = async (user: ReturnType<typeof api>) =>
    ((await user.get(base)).json().items as { kind: string }[]).map(it => it.kind).sort();

  it('developers and up list the imports', async () => {
    for (const user of [developer, spaceAdmin, admin]) expect(await kinds(user)).toEqual(['translation_import']);
  });

  it('by the role in the space, not the one in all spaces', async () => {
    expect(await kinds(member)).toEqual(['translation_import']);
    expect((await member.get(`${base}/${importTask}`)).statusCode).toBe(200);
    expect((await member.get(`${base}/${importTask}/logs`)).statusCode).toBe(200);
  });

  it('an editor and a viewer start no task, so they read none: the list, a task, its logs, its file', async () => {
    for (const user of [editor, viewer]) {
      for (const path of ['', `/${importTask}`, `/${importTask}/logs`, `/${importTask}/download`]) {
        expect((await user.get(`${base}${path}`)).statusCode).toBe(403);
      }
      expect((await user.delete(`${base}/${importTask}`)).statusCode).toBe(403);
    }
  });

  it('refuses to delete a task that is queued or running (409), so its space never runs two', async () => {
    for (const status of ['queued', 'in_progress'] as const) {
      const id = newUuid();
      await t.db.insert(tasks).values({ id, spaceId: S1, kind: 'translation_import', status });
      const response = await developer.delete(`${base}/${id}`);
      expect(response.statusCode).toBe(409);
      expect((await developer.get(`${base}/${id}`)).statusCode).toBe(200);
      await t.db.update(tasks).set({ status: 'finished' }).where(eq(tasks.id, id));
      expect((await developer.delete(`${base}/${id}`)).statusCode).toBe(204);
    }
  });
});
