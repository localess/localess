import { randomBytes } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { taskLogs, tasks, translations } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { STORAGE_DRIVER, StorageDriver } from '../src/infra/storage/storage.driver.js';
import { TaskRepository } from '../src/modules/tasks/repositories/task.repository.js';
import { TranslationTransferRepository } from '../src/modules/tasks/repositories/translation-transfer.repository.js';
import { STALE_AFTER_MS, TaskWorker } from '../src/modules/tasks/workers/task-worker.service.js';
import { SPACE_A, SPACE_B, SPACE_S } from './ids.js';
import { buildDrafts, createTestApp, draftSnapshots, insertSpace, TestApp, userWithAccess, XHR } from './test-app.js';

const en = { id: 'en', name: 'English' };
const de = { id: 'de', name: 'German' };

function multipart(fields: Record<string, string>, file: { filename: string; bytes: Buffer }) {
  const boundary = `----localess${randomBytes(8).toString('hex')}`;
  const parts: Buffer[] = Object.entries(fields).map(([name, value]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`),
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: application/json\r\n\r\n`,
    ),
    file.bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return { payload: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

describe('task worker: imports', () => {
  let t: TestApp;
  let cookie: string;

  beforeAll(async () => {
    t = await createTestApp();
    cookie = await userWithAccess(t, 'admin@example.com', { role: 'admin' });
    for (const id of [SPACE_A, SPACE_B]) await insertSpace(t.db, { id, name: id, locales: [en, de], defaultLocale: en });
    await t.db.insert(translations).values([
      { id: newUuid(), spaceId: SPACE_B, key: 'greeting', locales: { en: 'Hello', de: 'Hallo' }, labels: ['ui'] },
      { id: newUuid(), spaceId: SPACE_B, key: 'farewell', locales: { en: 'Bye' } },
    ]);
  });

  afterAll(() => t?.close());

  const headers = () => ({ ...XHR, cookie });

  /** Waits until the worker has finished the task (events reach it asynchronously), then reads what it logged. */
  async function settled(spaceId: string, id: string) {
    for (let i = 0; i < 200; i++) {
      await t.app.get(TaskWorker).whenIdle();
      const [task] = await t.db.select().from(tasks).where(eq(tasks.id, id));
      if (task.status === 'finished' || task.status === 'error') return { ...task, ...(await outcomeOf(spaceId, id)) };
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error(`task ${id} in ${spaceId} never finished`);
  }

  /** A task's outcome as its logs tell it: the error (last ERROR line), the problems (WARN lines) and the counts (INFO). */
  async function outcomeOf(spaceId: string, id: string) {
    const response = await t.request({ method: 'GET', url: `/api/app/spaces/${spaceId}/tasks/${id}/logs`, headers: headers() });
    const lines = response.json<{ level: string; message: string }[]>();
    const message = lines.filter(it => it.level === 'error').at(-1)?.message;
    const problems = lines
      .filter(it => it.level === 'warn' && /^[^ ]+: /.test(it.message))
      .map(it => ({ path: it.message.slice(0, it.message.indexOf(': ')), message: it.message.slice(it.message.indexOf(': ') + 2) }));
    const line = lines.find(it => /^[\d,]+ created · /.test(it.message))?.message;
    const numbers = line?.match(/[\d,]+/g)?.map(it => Number(it.replace(/,/g, '')));
    const counts = numbers && { created: numbers[0], updated: numbers[1], unchanged: numbers[2], skipped: numbers[3] };
    return { message, problems, counts, lines };
  }

  /** Imports key-value JSON (an object, or a file's bytes) into `locale`. */
  async function importTask(spaceId: string, values: object | Buffer, locale = 'de') {
    const bytes = Buffer.isBuffer(values) ? values : Buffer.from(JSON.stringify(values));
    const body = multipart({ kind: 'translation_import', type: 'translation-json-flat', locale }, { filename: 'import.json', bytes });
    const response = await t.request({
      method: 'POST',
      url: `/api/app/spaces/${spaceId}/tasks/import`,
      headers: { ...headers(), 'content-type': body.contentType },
      payload: body.payload,
    });
    expect(response.statusCode, response.body).toBe(201);
    return settled(spaceId, response.json().id);
  }

  it('refuses the retired kinds', async () => {
    for (const kind of ['schema_export', 'translation_export', 'asset_regen_metadata', 'CONTENT_EXPORT', 'ASSET_EXPORT']) {
      const response = await t.request({
        method: 'POST',
        url: `/api/app/spaces/${SPACE_A}/tasks`,
        headers: headers(),
        payload: { kind },
      });
      expect(response.statusCode, kind).toBe(400);
    }
    const imports: Record<string, string>[] = [
      { kind: 'schema_import' },
      { kind: 'translation_import', type: 'translation-full' },
      { kind: 'CONTENT_IMPORT' },
      { kind: 'ASSET_IMPORT' },
    ];
    for (const fields of imports) {
      const body = multipart(fields, { filename: 'import.localess.zip', bytes: Buffer.from('PK') });
      const response = await t.request({
        method: 'POST',
        url: `/api/app/spaces/${SPACE_A}/tasks/import`,
        headers: { ...headers(), 'content-type': body.contentType },
        payload: body.payload,
      });
      expect(response.statusCode, fields.kind).toBe(400);
    }
    expect(await t.db.select().from(tasks).where(eq(tasks.spaceId, SPACE_A))).toEqual([]);
  });

  it('publishes its progress as events carrying its kind, not as a column', async () => {
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    await importTask(SPACE_A, { progress: 'Fortschritt' });
    const events = publish.mock.calls.map(([event]) => event);
    publish.mockRestore();
    expect(events).toContainEqual(
      expect.objectContaining({
        entity: 'tasks',
        op: 'progress',
        kind: 'translation_import',
        progress: expect.objectContaining({ step: 'Writing' }),
      }),
    );
    // Every task and log event says its kind.
    expect(events.filter(it => it.entity === 'tasks' || it.entity === 'task_logs').every(it => it.kind === 'translation_import')).toBe(
      true,
    );
  });

  describe('translations', () => {
    const rowsOf = (spaceId: string) => t.db.select().from(translations).where(eq(translations.spaceId, spaceId));
    const keysOf = async (spaceId: string) => (await rowsOf(spaceId)).map(it => it.key);

    it('imports a key-value JSON file into a locale, creating missing keys and dropping the drafts', async () => {
      await buildDrafts(t, SPACE_B);
      expect(await draftSnapshots(t.db, SPACE_B)).not.toEqual([]);
      expect(await importTask(SPACE_B, { greeting: 'Servus', brandNew: 'Neu' })).toMatchObject({
        status: 'finished',
        counts: { created: 1, updated: 1, unchanged: 0, skipped: 0 },
      });
      const rows = await rowsOf(SPACE_B);
      // Only that locale's value: the other one and the labels stay.
      expect(rows.find(it => it.key === 'greeting')).toMatchObject({ locales: { en: 'Hello', de: 'Servus' }, labels: ['ui'] });
      expect(rows.find(it => it.key === 'brandNew')).toMatchObject({ locales: { de: 'Neu' } });
      expect(await draftSnapshots(t.db, SPACE_B)).toEqual([]);
      // The same file again changes nothing.
      expect((await importTask(SPACE_B, { greeting: 'Servus', brandNew: 'Neu' })).counts).toMatchObject({
        created: 0,
        updated: 0,
        unchanged: 2,
      });
    });

    it('refuses to create keys outside the key rule, naming them and writing nothing', async () => {
      expect(await importTask(SPACE_B, { 'fine.flat': 'Fine', 'trailing.': 'Bad' })).toMatchObject({
        status: 'error',
        message: 'The file has 1 problem.',
        problems: [{ path: 'trailing.', message: 'invalid key' }],
      });
      expect(await keysOf(SPACE_B)).not.toContain('fine.flat');
    });

    it('a file with 150 problems lists the first 100 of them', async () => {
      const task = await importTask(SPACE_B, Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`bad key ${i}`, 'x'])));
      expect(task.status).toBe('error');
      expect(task.message).toBe('The file has 150 problems; the first 100 are listed.');
      expect(task.lines.filter(it => it.level === 'warn')).toHaveLength(100);
    });

    it('keeps a value another user saves in another locale while the import runs', async () => {
      await t.db.insert(translations).values({ id: newUuid(), spaceId: SPACE_B, key: 'race.key', locales: { en: 'Old' } });
      const repository = t.app.get(TranslationTransferRepository);
      const original = repository.applyImport.bind(repository);
      const spy = vi.spyOn(repository, 'applyImport').mockImplementation(async (...args) => {
        // Saved from the editor between the import's read and its write.
        await t.db
          .update(translations)
          .set({ locales: { en: 'Old', de: 'Gleichzeitig' } })
          .where(and(eq(translations.spaceId, SPACE_B), eq(translations.key, 'race.key')));
        return original(...args);
      });
      const task = await importTask(SPACE_B, { 'race.key': 'New' }, 'en');
      spy.mockRestore();
      expect(task.status).toBe('finished');
      expect((await rowsOf(SPACE_B)).find(it => it.key === 'race.key')?.locales).toEqual({ en: 'New', de: 'Gleichzeitig' });
    });

    it('a failure while writing leaves nothing behind', async () => {
      const repository = t.app.get(TranslationTransferRepository);
      const original = repository.applyImport.bind(repository);
      // The last key was created meanwhile: its insert breaks the unique key, after every other write.
      const spy = vi.spyOn(repository, 'applyImport').mockImplementation(async (...args) => {
        await t.db.insert(translations).values({ id: newUuid(), spaceId: SPACE_B, key: 'half.last', locales: { en: 'Theirs' } });
        return original(...args);
      });
      const task = await importTask(SPACE_B, { 'half.first': 'x', 'half.last': 'x' });
      spy.mockRestore();
      expect(task.status).toBe('error');
      const rows = await rowsOf(SPACE_B);
      expect(rows.some(it => it.key === 'half.first')).toBe(false);
      expect(rows.find(it => it.key === 'half.last')?.locales).toEqual({ en: 'Theirs' });
    });

    it('refuses a file that is not a JSON object of strings', async () => {
      expect(await importTask(SPACE_B, Buffer.from('{not json'))).toMatchObject({
        status: 'error',
        message: 'It is not a JSON file of keys and values.',
      });
      expect(await importTask(SPACE_B, { a: 1 })).toMatchObject({ status: 'error', problems: [{ path: 'a' }] });
    });

    it('checks the upload: its fields, a .json file, at most 50 MB', async () => {
      const post = async (fields: Record<string, string>, filename: string, bytes: Buffer) => {
        const body = multipart(fields, { filename, bytes });
        return t.request({
          method: 'POST',
          url: `/api/app/spaces/${SPACE_B}/tasks/import`,
          headers: { ...headers(), 'content-type': body.contentType },
          payload: body.payload,
        });
      };
      const fields = { kind: 'translation_import', type: 'translation-json-flat', locale: 'de' };
      const wrong = await post(fields, 'de.zip', Buffer.from('{}'));
      expect(wrong.statusCode).toBe(400);
      expect(wrong.json().message).toMatch(/\.json/);
      expect((await post({ kind: fields.kind }, 'de.json', Buffer.from('{}'))).statusCode).toBe(400);
      expect((await post({ kind: fields.kind, type: fields.type }, 'de.json', Buffer.from('{}'))).statusCode).toBe(400);
      const flat = await post(fields, '../My File (1).json', Buffer.from('{}'));
      expect(flat.json()).toMatchObject({ params: { type: 'translation-json-flat', locale: 'de' }, file: { name: 'My-File-1-.json' } });
      // Stored under its sanitised name.
      expect(
        await t.app.get<StorageDriver>(STORAGE_DRIVER).stat(`spaces/${SPACE_B}/tasks/${flat.json().id}/My-File-1-.json`),
      ).toBeDefined();
      expect((await post(fields, 'de.json', Buffer.alloc(50 * 1024 * 1024 + 1, ' '))).statusCode).toBe(413);
      await t.app.get(TaskWorker).whenIdle();
    });

    it('refuses an import into a locale the space does not have', async () => {
      expect(await importTask(SPACE_B, { greeting: 'Salut' }, 'fr')).toMatchObject({
        status: 'error',
        message: 'Locale fr is not in the space locales.',
      });
    });
  });
});

// Queue tasks, by the names the assertions use.
const Q = {
  older: '00000000-0000-7000-8000-0000000000d1',
  newer: '00000000-0000-7000-8000-0000000000d2',
  stuck: '00000000-0000-7000-8000-0000000000d3',
  running: '00000000-0000-7000-8000-0000000000d4',
} as const;
// More spaces for the queue, by the names the assertions use.
const SPACE_T = '00000000-0000-7000-8000-0000000000e1';
const SPACE_U = '00000000-0000-7000-8000-0000000000e2';
const SPACE_V = '00000000-0000-7000-8000-0000000000e3';

describe('task worker: queue', () => {
  let t: TestApp;

  beforeAll(async () => {
    // The worker is driven by hand here.
    t = await createTestApp({ LOCALESS_TASK_WORKER: 'false' });
    for (const id of [SPACE_S, SPACE_T, SPACE_U, SPACE_V]) await insertSpace(t.db, { id, name: id, locales: [en], defaultLocale: en });
  });

  afterAll(() => t?.close());

  // Each test leaves the queue empty: its tasks are deleted at the end.
  const clear = () => t.db.delete(tasks);

  it('hands each task to exactly one claimant, oldest first', async () => {
    await t.db.insert(tasks).values([
      { id: Q.older, spaceId: SPACE_S, kind: 'translation_import', status: 'queued', createdAt: new Date('2026-01-01') },
      { id: Q.newer, spaceId: SPACE_T, kind: 'translation_import', status: 'queued', createdAt: new Date('2026-01-02') },
    ]);
    const worker = t.app.get(TaskWorker);
    const claims = await Promise.all([worker.claim(), worker.claim(), worker.claim()]);
    const claimed = claims.filter(Boolean).map(it => it!.id);
    expect(claimed.sort()).toEqual([Q.older, Q.newer]);
    const rows = await t.db.select().from(tasks);
    expect(rows.every(row => row.status === 'in_progress' && row.lockedBy === worker.workerId)).toBe(true);
    await clear();
  });

  it('never claims a second task of a space while one runs; another space goes ahead', async () => {
    await t.db.insert(tasks).values([
      { id: newUuid(), spaceId: SPACE_S, kind: 'translation_import', status: 'in_progress', lockedBy: 'other', heartbeatAt: new Date() },
      { id: newUuid(), spaceId: SPACE_S, kind: 'translation_import', status: 'queued', createdAt: new Date('2026-01-01') },
      { id: newUuid(), spaceId: SPACE_T, kind: 'translation_import', status: 'queued', createdAt: new Date('2026-01-02') },
    ]);
    const worker = t.app.get(TaskWorker);
    expect((await worker.claim())?.spaceId).toBe(SPACE_T);
    expect(await worker.claim()).toBeUndefined();
    await clear();
  });

  it('two simultaneous claimants of one space: one gets a task, the other nothing', async () => {
    await t.db.insert(tasks).values([
      { id: newUuid(), spaceId: SPACE_U, kind: 'translation_import', status: 'queued', createdAt: new Date('2026-01-01') },
      { id: newUuid(), spaceId: SPACE_U, kind: 'translation_import', status: 'queued', createdAt: new Date('2026-01-02') },
    ]);
    const worker = t.app.get(TaskWorker);
    const claims = await Promise.all([worker.claim(), worker.claim()]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    await clear();
  });

  it('an instance that stopped frees its space after 5 minutes without a heartbeat; a live one keeps its tasks', async () => {
    const gone = newUuid();
    const alive = newUuid();
    await t.db.insert(tasks).values([
      {
        id: gone,
        spaceId: SPACE_T,
        kind: 'translation_import',
        status: 'in_progress',
        lockedBy: 'gone',
        heartbeatAt: new Date(Date.now() - 6 * 60_000),
      },
      {
        id: alive,
        spaceId: SPACE_U,
        kind: 'translation_import',
        status: 'in_progress',
        lockedBy: 'alive',
        heartbeatAt: new Date(Date.now() - 6 * 60_000),
      },
    ]);
    // The live instance beats: its task's lock is fresh again.
    await t.app.get(TaskRepository).heartbeat('alive');
    await t.app.get(TaskWorker).failStale();
    expect((await t.db.select().from(tasks).where(eq(tasks.id, gone)))[0].status).toBe('error');
    expect((await t.db.select().from(tasks).where(eq(tasks.id, alive)))[0].status).toBe('in_progress');
    await clear();
  });

  it('marks tasks interrupted mid-run as failed instead of running them again', async () => {
    await t.db.insert(tasks).values([
      {
        id: Q.stuck,
        spaceId: SPACE_S,
        kind: 'translation_import',
        status: 'in_progress',
        lockedBy: 'gone',
        heartbeatAt: new Date(Date.now() - STALE_AFTER_MS - 1000),
      },
      { id: Q.running, spaceId: SPACE_V, kind: 'translation_import', status: 'in_progress', lockedBy: 'alive', heartbeatAt: new Date() },
    ]);
    await t.app.get(TaskWorker).failStale();
    const [stuck] = await t.db.select().from(tasks).where(eq(tasks.id, Q.stuck));
    const [running] = await t.db.select().from(tasks).where(eq(tasks.id, Q.running));
    expect(stuck).toMatchObject({ status: 'error', lockedBy: null, heartbeatAt: null });
    expect(stuck.finishedAt).toBeInstanceOf(Date);
    const lines = await t.db.select().from(taskLogs).where(eq(taskLogs.taskId, Q.stuck));
    expect(lines).toEqual([expect.objectContaining({ level: 'error', message: 'Interrupted: the server running it stopped' })]);
    expect(running.status).toBe('in_progress');
  });

  it('a claimed task has started_at and a heartbeat; a finished one finished_at and no lock', async () => {
    await clear();
    const id = newUuid();
    await t.db.insert(tasks).values({ id, spaceId: SPACE_V, kind: 'translation_import', status: 'queued' });
    const worker = t.app.get(TaskWorker);
    const claimed = await worker.claim();
    expect(claimed).toMatchObject({ id, status: 'in_progress', lockedBy: worker.workerId });
    expect(claimed?.startedAt).toBeInstanceOf(Date);
    expect(claimed?.heartbeatAt).toBeInstanceOf(Date);
    await t.app.get(TaskRepository).finish(claimed!, worker.workerId, { status: 'finished' });
    const [done] = await t.db.select().from(tasks).where(eq(tasks.id, id));
    expect(done).toMatchObject({ status: 'finished', lockedBy: null, heartbeatAt: null });
    expect(done.finishedAt!.getTime()).toBeGreaterThanOrEqual(done.startedAt!.getTime());
    await clear();
  });
});
