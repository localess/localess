import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { tasks } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { S1, S2 } from './ids.js';
import { api, createTestApp, insertSpace, TestApp, userWithAccess } from './test-app.js';

const en = { id: 'en', name: 'English' };
const base = `/api/app/spaces/${S1}/tasks/active`;

describe('app API: active tasks, for every role', () => {
  let t: TestApp;
  let viewer: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  const running = newUuid();
  const queued = newUuid();

  beforeAll(async () => {
    // The worker is off: the tasks stay as inserted.
    t = await createTestApp({ LOCALESS_TASK_WORKER: 'false' });
    await insertSpace(t.db, { id: S1, name: 'S', locales: [en], defaultLocale: en });
    viewer = api(t, await userWithAccess(t, 'viewer@example.com', { role: 'viewer' }));
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
    await t.db.insert(tasks).values([
      {
        id: running,
        spaceId: S1,
        kind: 'translation_import',
        status: 'in_progress',
        params: { type: 'translation-json-flat', locale: 'en' },
        file: { name: 'en.json', size: 10 },
        createdAt: new Date('2026-01-01'),
        startedAt: new Date('2026-01-01'),
      },
      { id: queued, spaceId: S1, kind: 'translation_translate', status: 'queued', createdAt: new Date('2026-01-02') },
      { id: newUuid(), spaceId: S1, kind: 'translation_import', status: 'finished', createdAt: new Date('2026-01-03') },
      { id: newUuid(), spaceId: S1, kind: 'translation_import', status: 'error', createdAt: new Date('2026-01-04') },
    ]);
  });

  afterAll(() => t?.close());

  it('answers the queued and running tasks of every kind, oldest first, to a role that may start none of them', async () => {
    const response = await viewer.get(base);
    expect(response.statusCode).toBe(200);
    expect(response.json<{ id: string; status: string }[]>().map(it => [it.id, it.status])).toEqual([
      [running, 'in_progress'],
      [queued, 'queued'],
    ]);
  });

  it('filters by kind', async () => {
    const ids = async (query: string) => (await editor.get(`${base}${query}`)).json<{ id: string }[]>().map(it => it.id);
    expect(await ids('?kind=translation_import')).toEqual([running]);
    expect(await ids('?kind=translation_import&kind=translation_translate')).toEqual([running, queued]);
  });

  it('leaves the file out: reading it stays with the roles of its kind', async () => {
    const [task] = (await viewer.get(base)).json<Record<string, unknown>[]>();
    expect(task).not.toHaveProperty('file');
    expect(task).toMatchObject({ kind: 'translation_import', params: { type: 'translation-json-flat', locale: 'en' } });
  });

  it("answers a running task's latest progress, kept from its events, until its row changes", async () => {
    const events = t.app.get(EventService);
    const progressOf = async () =>
      (await viewer.get(base)).json<{ id: string; progress?: unknown }[]>().find(it => it.id === running)?.progress;
    expect(await progressOf()).toBeUndefined();
    await events.publish({
      spaceId: S1,
      entity: 'tasks',
      id: running,
      op: 'progress',
      kind: 'translation_import',
      progress: { step: 'Writing', done: 1, total: 4 },
    });
    await events.publish({
      spaceId: S1,
      entity: 'tasks',
      id: running,
      op: 'progress',
      kind: 'translation_import',
      progress: { step: 'Writing', done: 3, total: 4 },
    });
    await vi.waitFor(async () => expect(await progressOf()).toEqual({ step: 'Writing', done: 3, total: 4 }));
    await events.publish({ spaceId: S1, entity: 'tasks', id: running, op: 'updated', kind: 'translation_import' });
    await vi.waitFor(async () => expect(await progressOf()).toBeUndefined());
  });

  it('answers 404 for an unknown space', async () => {
    expect((await viewer.get(`/api/app/spaces/${S2}/tasks/active`)).statusCode).toBe(404);
  });
});
