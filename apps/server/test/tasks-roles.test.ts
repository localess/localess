import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { tasks } from '../src/infra/database/schema.js';
import { S1 } from './ids.js';
import { api, createTestApp, insertSpace, TestApp, userWithAccess } from './test-app.js';

const en = { id: 'en', name: 'English' };
const base = `/api/app/spaces/${S1}/tasks`;

describe('app API: tasks, each role sees the kinds it may start', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let developer: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  let spaceAdmin: ReturnType<typeof api>;
  /** A viewer in all spaces, a developer in this one. */
  let member: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;
  const schemaTask = newUuid();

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
      { id: schemaTask, spaceId: S1, kind: 'schema_export', status: 'finished', createdAt: new Date('2026-01-01') },
      { id: newUuid(), spaceId: S1, kind: 'translation_export', status: 'finished', createdAt: new Date('2026-01-02') },
      {
        id: newUuid(),
        spaceId: S1,
        kind: 'translation_translate',
        status: 'finished',
        params: { type: 'translation-translate', sourceLocale: 'en', targetLocale: 'de', overwrite: false },
        createdAt: new Date('2026-01-03'),
      },
      { id: newUuid(), spaceId: S1, kind: 'asset_regen_metadata', status: 'finished', createdAt: new Date('2026-01-04') },
    ]);
  });

  afterAll(() => t?.close());

  const kinds = async (user: ReturnType<typeof api>, query = '') =>
    ((await user.get(`${base}${query}`)).json().items as { kind: string }[]).map(it => it.kind).sort();

  it('each role lists only the kinds it may start', async () => {
    expect(await kinds(editor)).toEqual(['translation_translate']);
    expect(await kinds(developer)).toEqual(['schema_export', 'translation_export', 'translation_translate']);
    for (const user of [spaceAdmin, admin])
      expect(await kinds(user)).toEqual(['asset_regen_metadata', 'schema_export', 'translation_export', 'translation_translate']);
  });

  it('by the role in the space, not the one in all spaces', async () => {
    expect(await kinds(member)).toEqual(['schema_export', 'translation_export', 'translation_translate']);
    expect((await member.get(`${base}/${schemaTask}`)).statusCode).toBe(200);
    expect((await member.get(`${base}/${schemaTask}/logs`)).statusCode).toBe(200);
    expect((await member.post(base, { kind: 'asset_regen_metadata' })).statusCode).toBe(403);
  });

  it('counts only those kinds', async () => {
    expect((await developer.get(base)).json().total).toBe(3);
    expect((await editor.get(base)).json().total).toBe(1);
  });

  it('another kind is 404: the task, its logs, its file', async () => {
    for (const path of ['', '/logs', '/download']) {
      expect((await editor.get(`${base}/${schemaTask}${path}`)).statusCode).toBe(404);
    }
    expect((await developer.get(`${base}/${schemaTask}`)).statusCode).toBe(200);
  });

  it('a kind filter outside the role answers an empty page', async () => {
    expect((await editor.get(`${base}?kind=schema_export`)).json()).toMatchObject({ items: [], total: 0 });
    expect(await kinds(editor, '?kind=schema_export&kind=translation_translate')).toEqual(['translation_translate']);
  });

  it('a viewer reads no tasks', async () => {
    expect((await viewer.get(base)).statusCode).toBe(403);
  });

  it('records who started a task', async () => {
    const created = await developer.post(base, { kind: 'translation_export' });
    expect(created.statusCode).toBe(201);
    expect(created.json().createdBy).toMatchObject({ email: 'developer@example.com' });
    expect((await developer.get(`${base}/${created.json().id}`)).json().createdBy).toMatchObject({ email: 'developer@example.com' });
  });

  it('refuses to delete a task that is queued or running (409), so its space never runs two', async () => {
    for (const status of ['queued', 'in_progress'] as const) {
      const id = newUuid();
      await t.db.insert(tasks).values({ id, spaceId: S1, kind: 'translation_export', status });
      const response = await developer.delete(`${base}/${id}`);
      expect(response.statusCode).toBe(409);
      expect((await developer.get(`${base}/${id}`)).statusCode).toBe(200);
      await t.db.update(tasks).set({ status: 'finished' }).where(eq(tasks.id, id));
      expect((await developer.delete(`${base}/${id}`)).statusCode).toBe(204);
    }
  });
});
