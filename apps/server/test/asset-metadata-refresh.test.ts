import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { assets } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { STORAGE_DRIVER, type StorageDriver } from '../src/infra/storage/storage.driver.js';
import { AssetMetadataRepository } from '../src/modules/assets/repositories/asset-metadata.repository.js';
import { AssetMetadataRefreshService } from '../src/modules/assets/services/asset-metadata-refresh.service.js';
import { ASSET_METADATA_VERSION, AssetMetadataService } from '../src/shared/services/asset-metadata.service.js';
import { BackgroundJobService } from '../src/shared/services/background-job.service.js';
import { SPACE_A, SPACE_B } from './ids.js';
import { createSecondInstance, createTestApp, insertSpace, type TestApp } from './test-app.js';

const en = { id: 'en', name: 'English' };
/** What an older extraction could have left. */
const known = { type: 'image', format: 'jpg', width: 640, height: 480 };
const UPDATED = new Date('2026-01-02T03:04:05Z');

describe('asset metadata read again after its extraction changed', () => {
  let t: TestApp;
  let storage: StorageDriver;
  let refresh: AssetMetadataRefreshService;

  beforeAll(async () => {
    t = await createTestApp();
    storage = t.app.get<StorageDriver>(STORAGE_DRIVER);
    refresh = t.app.get(AssetMetadataRefreshService);
    for (const id of [SPACE_A, SPACE_B]) await insertSpace(t.db, { id, name: id, locales: [en], defaultLocale: en });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await t.db.delete(assets);
  });

  afterAll(() => t?.close());

  const sample = (name: string) => readFile(join(import.meta.dirname, 'fixtures/metadata', name));

  /** A file asset of an earlier version (none unless said), stored when it has bytes. */
  async function file(name: string, type: string, bytes: Buffer | null, values: Partial<typeof assets.$inferInsert> = {}): Promise<string> {
    const id = newUuid();
    const spaceId = values.spaceId ?? SPACE_A;
    if (bytes) await storage.put(`spaces/${spaceId}/assets/${id}/${name}`, bytes);
    await t.db
      .insert(assets)
      .values({ id, spaceId, kind: 'file', name, originalName: name, extension: '', type, md5: 'md5', updatedAt: UPDATED, ...values });
    return id;
  }

  const row = async (id: string) => (await t.db.select().from(assets).where(eq(assets.id, id)))[0];

  const run = (service = refresh) => service.refresh(new AbortController().signal);

  it('reads outdated images and videos of every space, and nothing else about them changes', async () => {
    const photo = await file('photo.jpg', 'image/jpeg', await sample('photo-turned.jpg'), { metadata: known, metadataVersion: 0 });
    const clip = await file('clip.mp4', 'video/mp4', await sample('clip.mp4'), { spaceId: SPACE_B });
    const terms = await file('terms.pdf', 'application/pdf', Buffer.from('%PDF-1.4'));

    await run();

    expect(await row(photo)).toMatchObject({
      metadata: { type: 'image', format: 'jpg', width: 48, height: 64, orientation: 'portrait' },
      metadataVersion: ASSET_METADATA_VERSION,
      // The caption in the file stays there: someone may have removed the alt text.
      alt: null,
      updatedAt: UPDATED,
    });
    expect(await row(clip)).toMatchObject({ metadata: { type: 'video', duration: 3 }, metadataVersion: ASSET_METADATA_VERSION });
    expect(await row(terms)).toMatchObject({ metadata: null, metadataVersion: null });
  });

  it('leaves the assets of the current version, or a newer one, alone', async () => {
    await file('a.png', 'image/png', await sample('transparent.png'), { metadata: known, metadataVersion: ASSET_METADATA_VERSION });
    // Read by a newer build, before going back to this one.
    await file('b.png', 'image/png', await sample('transparent.png'), { metadata: known, metadataVersion: ASSET_METADATA_VERSION + 1 });
    const extract = vi.spyOn(t.app.get(AssetMetadataService), 'extract');

    await run();

    expect(extract).not.toHaveBeenCalled();
  });

  it('a damaged or missing file keeps what is known, and is not read again', async () => {
    const damaged = await file('damaged.jpg', 'image/jpeg', Buffer.from('not an image'), { metadata: known });
    const gone = await file('gone.jpg', 'image/jpeg', null, { metadata: known });

    await run();

    for (const id of [damaged, gone]) expect(await row(id)).toMatchObject({ metadata: known, metadataVersion: ASSET_METADATA_VERSION });
    const stat = vi.spyOn(storage, 'stat');
    await run();
    expect(stat).not.toHaveBeenCalled();
  });

  it('leaves an asset imported without its file: its upload reads it', async () => {
    const id = await file('large.mp4', 'video/mp4', null, { md5: null });
    await run();
    expect((await row(id)).metadataVersion).toBeNull();
  });

  it('storage out of reach counts against no file: the run stops after 5, the next one starts over', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await file(`p${i}.png`, 'image/png', await sample('transparent.png'), { metadata: known }));
    const stat = vi.spyOn(storage, 'stat').mockRejectedValue(new Error('connection refused'));

    // More runs than a file has tries.
    for (let i = 0; i < 4; i++) await run();

    expect(stat).toHaveBeenCalledTimes(4 * 5);
    for (const id of ids) expect(await row(id)).toMatchObject({ metadata: known, metadataVersion: null, metadataTries: 0 });
    stat.mockRestore();
    await run();
    for (const id of ids) expect(await row(id)).toMatchObject({ metadata: { width: 32 }, metadataVersion: ASSET_METADATA_VERSION });
  });

  /** `extract` cannot read these files, as when their copy does not fit into the temp folder. */
  function unreadable(ids: string[]) {
    const service = t.app.get(AssetMetadataService);
    const extract = service.extract.bind(service);
    const spy = vi
      .spyOn(service, 'extract')
      .mockImplementation((key, ...rest) => (ids.some(id => key.includes(id)) ? Promise.resolve({}) : extract(key, ...rest)));
    return { reads: (id: string) => spy.mock.calls.filter(([key]) => key.includes(id)).length };
  }

  it('files that can never be read do not hold up the others, and keep what is known after 3 tries, whatever restarts', async () => {
    const bad: string[] = [];
    for (let i = 0; i < 7; i++) bad.push(await file(`bad${i}.png`, 'image/png', await sample('transparent.png'), { metadata: known }));
    const good = await file('good.png', 'image/png', await sample('transparent.png'));
    const files = unreadable(bad);
    // Only the database remembers: a server that runs on request starts again for each run.
    const restarted = () =>
      run(
        new AssetMetadataRefreshService(
          storage,
          t.app.get(AssetMetadataRepository),
          t.app.get(AssetMetadataService),
          t.app.get(BackgroundJobService),
        ),
      );

    await restarted();
    expect((await row(good)).metadataVersion).toBeNull();
    await restarted();
    expect(await row(good)).toMatchObject({ metadata: { width: 32 }, metadataVersion: ASSET_METADATA_VERSION, metadataTries: 0 });

    for (let i = 0; i < 4; i++) await restarted();
    for (const id of bad) {
      expect(files.reads(id)).toBe(3);
      expect(await row(id)).toMatchObject({
        metadata: known,
        metadataVersion: ASSET_METADATA_VERSION,
        metadataTries: 0,
        updatedAt: UPDATED,
      });
    }
  });

  it('tries a file once in a run', async () => {
    const bad = await file('bad.png', 'image/png', await sample('transparent.png'));
    const files = unreadable([bad]);
    await run();
    expect(files.reads(bad)).toBe(1);
    expect(await row(bad)).toMatchObject({ metadataVersion: null, metadataTries: 1 });
  });

  it('counts the try before the file is read, and leaves a file that took the server down 3 times', async () => {
    const id = await file('huge.png', 'image/png', await sample('transparent.png'), { metadata: known });
    const service = t.app.get(AssetMetadataService);
    const extract = vi.spyOn(service, 'extract').mockImplementation(async () => {
      expect((await row(id)).metadataTries).toBe(extract.mock.calls.length);
      // As far as the database can tell, the server is gone: nothing more is written.
      throw new Error('killed');
    });

    for (let i = 0; i < 3; i++) await expect(run()).rejects.toThrow('killed');
    await run();

    expect(extract).toHaveBeenCalledTimes(3);
    expect(await row(id)).toMatchObject({ metadata: known, metadataVersion: ASSET_METADATA_VERSION, metadataTries: 0 });
  });

  it('tells open screens once per space, and only when something changed', async () => {
    for (const name of ['1.png', '2.png']) await file(name, 'image/png', await sample('transparent.png'));
    await file('3.png', 'image/png', await sample('transparent.png'), { spaceId: SPACE_B });
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    const told = () => publish.mock.calls.map(([event]) => event).filter(it => it.entity === 'assets');

    await run();
    expect(told()).toEqual([SPACE_A, SPACE_B].sort().map(spaceId => ({ spaceId, entity: 'assets', op: 'updated' })));

    publish.mockClear();
    await t.db.update(assets).set({ metadataVersion: null });
    await run();
    expect(told()).toEqual([]);
  });

  it('works on one asset at a time over all instances, and people can edit it meanwhile', async () => {
    const id = await file('photo.png', 'image/png', await sample('transparent.png'));
    const repository = t.app.get(AssetMetadataRepository);
    const other = vi.fn();
    await repository.next(ASSET_METADATA_VERSION, undefined, async asset => {
      expect(asset.id).toBe(id);
      expect(await repository.next(ASSET_METADATA_VERSION, undefined, other)).toBeUndefined();
      await t.db
        .update(assets)
        .set({ name: 'renamed', alt: 'A square' })
        .where(and(eq(assets.spaceId, SPACE_A), eq(assets.id, id)));
      return { type: 'image' };
    });
    expect(other).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ name: 'renamed', alt: 'A square', metadata: { type: 'image' } });
  });

  it('two servers at once: the second one stops while the first works, and each file is read once', async () => {
    const other = await createSecondInstance(t);
    try {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push(await file(`p${i}.png`, 'image/png', await sample('transparent.png')));

      const service = t.app.get(AssetMetadataService);
      const extract = service.extract.bind(service);
      let reading = () => {};
      let goOn = () => {};
      const started = new Promise<void>(resolve => (reading = resolve));
      const gate = new Promise<void>(resolve => (goOn = resolve));
      const here = vi.spyOn(service, 'extract').mockImplementation(async (...args) => {
        reading();
        await gate;
        return extract(...args);
      });
      const there = vi.spyOn(other.get(AssetMetadataService), 'extract');

      const first = run();
      await started;
      await run(other.get(AssetMetadataRefreshService));
      expect(there).not.toHaveBeenCalled();

      // Both run on from here, whichever gets each file.
      goOn();
      await Promise.all([first, run(other.get(AssetMetadataRefreshService))]);
      const read = [...here.mock.calls, ...there.mock.calls].map(([key]) => key.split('/')[3]);
      expect(read.sort()).toEqual([...ids].sort());
      for (const id of ids) expect((await row(id)).metadataVersion).toBe(ASSET_METADATA_VERSION);
    } finally {
      await other.close();
    }
  });
});
