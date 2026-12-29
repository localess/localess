import {
  AssetMetadata,
  ContentDocumentApi,
  ContentDocumentStorage,
  ContentKind,
  ContentMetadata,
  type ContentResolve,
  type ContentResolved,
} from '@localess/shared';
import { Injectable, NotFoundException } from '@nestjs/common';

import { isUuid } from '../../../infra/database/id.js';
import { identifySpaceLocale, isDraft } from '../../../infra/http/v1/v1-request.js';
import type { SpaceWithLocales } from '../../../shared/entities/space.entity.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { toAssetMetadata } from '../../../shared/transformers/content.transformer.js';
import { ContentDeliveryRepository } from '../repositories/content-delivery.repository.js';
import { stripStorageIds } from '../utils/strip-storage-ids.js';

export interface LinkFilter {
  parentSlug?: string;
  excludeChildren: boolean;
  kind?: ContentKind;
}

/** A document in one locale as served. */
export interface LocaleDocument {
  document: ContentDocumentStorage;
  /** The locale found: the requested one, else the space's default locale. */
  resolvedLocale: string;
}

/**
 * Content reads for the public v1 API, from the stored snapshots: published documents as their publish wrote them,
 * drafts and the `/links` lists built on the first request after a write dropped them. The documents of a space share one
 * `cv` per version (`findDocumentsVersion`); a `/links` list has its own, its `built_at`.
 */
@Injectable()
export class ContentDeliveryService {
  constructor(
    private readonly contentDeliveryRepository: ContentDeliveryRepository,
    private readonly spaceLookupRepository: SpaceLookupRepository,
  ) {}

  findSpace(spaceId: string): Promise<SpaceWithLocales | undefined> {
    return this.spaceLookupRepository.findOne(spaceId);
  }

  /**
   * The `cv` of every document of the space in `version`. Read it before anything else of the answer: a write in between then
   * puts a newer answer under the old `cv`, which nobody is sent to any more, never an old one under the new `cv`.
   */
  async findDocumentsVersion(spaceId: string, version: unknown): Promise<number> {
    if (!isUuid(spaceId)) return 0;
    return (await this.contentDeliveryRepository.findChangedAt(spaceId, isDraft(version) ? 'draft' : 'published'))?.getTime() ?? 0;
  }

  findContentIdByFullSlug(spaceId: string, fullSlug: string): Promise<string | undefined> {
    return this.contentDeliveryRepository.findIdByFullSlug(spaceId, fullSlug);
  }

  /** Snapshots of `ids` in `locale` (published, or drafts built when missing). Missing ones are absent. */
  private async localeDocuments(
    spaceId: string,
    ids: string[],
    locale: string,
    draft: boolean,
  ): Promise<Map<string, ContentDocumentStorage>> {
    ids = [...new Set(ids.filter(isUuid))];
    if (!ids.length) return new Map();
    const rows = draft
      ? await this.contentDeliveryRepository.findDrafts(spaceId, ids, locale)
      : await this.contentDeliveryRepository.findPublished(spaceId, ids, locale);
    return new Map(rows.map(row => [row.contentId, row.data]));
  }

  /**
   * The document in `locale`, else in the space's default locale (what `resolveLocaleFilePath` did with the two
   * Storage files): a locale added since the publish, or one never published. A draft is built for any locale.
   */
  async findLocaleDocument(
    space: SpaceWithLocales,
    contentId: string,
    locale: string,
    version: unknown,
  ): Promise<LocaleDocument | undefined> {
    const draft = isDraft(version);
    const primary = (await this.localeDocuments(space.id, [contentId], locale, draft)).get(contentId);
    if (primary) return { document: primary, resolvedLocale: locale };
    const fallbackLocale = space.defaultLocaleId;
    if (fallbackLocale === locale) return undefined;
    const fallback = (await this.localeDocuments(space.id, [contentId], fallbackLocale, draft)).get(contentId);
    return fallback ? { document: fallback, resolvedLocale: fallbackLocale } : undefined;
  }

  /** Resolved `references`, one level deep, without their own id arrays. Same locale, no fallback. */
  async resolveReferences(spaceId: string, ids: string[], locale: string, version: unknown): Promise<Record<string, ContentDocumentApi>> {
    // A malformed stored id is skipped like a missing one rather than failing the whole response.
    const valid = [...new Set(ids.filter(isUuid))];
    const found = await this.localeDocuments(spaceId, valid, locale, isDraft(version));
    const resolved: Record<string, ContentDocumentApi> = {};
    for (const id of valid) {
      const document = found.get(id);
      if (document) resolved[id] = stripStorageIds(document);
    }
    return resolved;
  }

  /**
   * Link targets' metadata, from the `/links` list of `version`: a published read resolves folders and published
   * documents only (as `GET /links` lists them), a draft read every item. Other targets (deleted, never published) are
   * skipped.
   */
  async resolveLinks(spaceId: string, ids: string[], version: unknown): Promise<Record<string, ContentMetadata>> {
    const unique = [...new Set(ids.filter(isUuid))];
    if (!unique.length) return {};
    const snapshot = await this.contentDeliveryRepository.findLinks(spaceId, isDraft(version) ? 'draft' : 'published');
    const resolved: Record<string, ContentMetadata> = {};
    for (const id of unique) {
      const link = snapshot.data[id];
      if (link) resolved[id] = link;
    }
    return resolved;
  }

  /** Asset metadata for FILE assets; folders and deleted assets are skipped. */
  async resolveAssets(spaceId: string, ids: string[]): Promise<Record<string, AssetMetadata>> {
    const unique = [...new Set(ids.filter(isUuid))];
    if (!unique.length) return {};
    const rows = await this.contentDeliveryRepository.findAssets(spaceId, unique);
    const byId = new Map(rows.map(row => [row.id, row]));
    const resolved: Record<string, AssetMetadata> = {};
    for (const id of unique) {
      const asset = byId.get(id);
      if (!asset || asset.kind !== 'file') continue;
      resolved[id] = toAssetMetadata(asset);
    }
    return resolved;
  }

  /**
   * What the data of a live edit points to, as a draft read with every `resolve*` flag answers it: the Visual Editor
   * sends it to the page with the edit.
   */
  async resolveForEditor(spaceId: string, { locale, assets, links, references }: ContentResolve): Promise<ContentResolved> {
    const space = await this.findSpace(spaceId);
    if (!space) throw new NotFoundException('Space not found');
    const [resolvedAssets, resolvedLinks, resolvedReferences] = await Promise.all([
      this.resolveAssets(spaceId, assets),
      this.resolveLinks(spaceId, links, 'draft'),
      this.resolveReferences(spaceId, references, identifySpaceLocale(space, locale), 'draft'),
    ]);
    return { assets: resolvedAssets, links: resolvedLinks, references: resolvedReferences };
  }

  /**
   * `GET /links` of `version` and its `built_at`. `parentSlug` selects a folder's subtree (or only its direct children
   * with `excludeChildren`); without it, the whole space (or the root level).
   *
   * The subtree used to be the Firestore range `parentSlug >= p AND < p + "/~"`, which also matched sibling folders
   * sharing the prefix (`blog-archive` under `blog`). It is an exact prefix match.
   */
  async findLinks(
    spaceId: string,
    version: unknown,
    filter: LinkFilter,
  ): Promise<{ links: Record<string, ContentMetadata>; builtAt: Date }> {
    const snapshot = await this.contentDeliveryRepository.findLinks(spaceId, isDraft(version) ? 'draft' : 'published');
    const all = Object.values(snapshot.data);
    const { parentSlug, excludeChildren, kind } = filter;
    const links = all.filter(
      it =>
        (parentSlug
          ? it.parentSlug === parentSlug || (!excludeChildren && it.parentSlug.startsWith(`${parentSlug}/`))
          : !excludeChildren || it.parentSlug === '') &&
        (!kind || it.kind === kind),
    );
    return { links: Object.fromEntries(links.map(it => [it.id, it])), builtAt: snapshot.builtAt };
  }
}
