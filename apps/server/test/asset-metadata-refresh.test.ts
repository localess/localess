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
    await refresh.whenIdle();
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

  async function run(): Promise<void> {
    refresh.kick();
    await refresh.whenIdle();
  }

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

  it('storage out of reach marks nothing: the run stops after 5 files, the next one starts over', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await file(`p${i}.png`, 'image/png', await sample('transparent.png'), { metadata: known }));
    const stat = vi.spyOn(storage, 'stat').mockRejectedValue(new Error('connection refused'));

    await run();

    expect(stat).toHaveBeenCalledTimes(5);
    for (const id of ids) expect(await row(id)).toMatchObject({ metadata: known, metadataVersion: null });
    stat.mockRestore();
    await run();
    for (const id of ids) expect(await row(id)).toMatchObject({ metadata: { width: 32 }, metadataVersion: ASSET_METADATA_VERSION });
  });

  it('a file that can never be read does not hold up the others, and is left alone after 3 runs', async () => {
    const bad = await file('bad.png', 'image/png', await sample('transparent.png'));
    const good = await file('good.png', 'image/png', await sample('transparent.png'));
    const service = t.app.get(AssetMetadataService);
    const original = service.extract.bind(service);
    const extract = vi
      .spyOn(service, 'extract')
      .mockImplementation((key, ...rest) => (key.includes(bad) ? Promise.resolve({}) : original(key, ...rest)));

    for (let i = 0; i < 4; i++) await run();

    expect(extract.mock.calls.filter(([key]) => key.includes(bad))).toHaveLength(3);
    expect((await row(good)).metadataVersion).toBe(ASSET_METADATA_VERSION);
    expect((await row(bad)).metadataVersion).toBeNull();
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
      const otherRefresh = other.get(AssetMetadataRefreshService);
      await otherRefresh.whenIdle();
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

      refresh.kick();
      await started;
      otherRefresh.kick();
      await otherRefresh.whenIdle();
      expect(there).not.toHaveBeenCalled();

      // Both run on from here, whichever gets each file.
      goOn();
      otherRefresh.kick();
      await Promise.all([refresh.whenIdle(), otherRefresh.whenIdle()]);
      const read = [...here.mock.calls, ...there.mock.calls].map(([key]) => key.split('/')[3]);
      expect(read.sort()).toEqual([...ids].sort());
      for (const id of ids) expect((await row(id)).metadataVersion).toBe(ASSET_METADATA_VERSION);
    } finally {
      await other.close();
    }
  });

  it('starts by itself with the server', async () => {
    const next = vi.spyOn(t.app.get(AssetMetadataRepository), 'next');
    refresh.onApplicationBootstrap();
    await refresh.whenIdle();
    expect(next).toHaveBeenCalled();
  });
});
