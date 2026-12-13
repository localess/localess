import { isTranslationKey, type TranslationActionResponse, WebhookEvent } from '@localess/shared';
import { Injectable } from '@nestjs/common';

import type { SpaceWithLocales } from '../../../shared/entities/space.entity.js';
import type { TranslationSnapshotEntity } from '../../../shared/entities/translation-snapshot.entity.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { WebhookDispatcher } from '../../../shared/services/webhook-dispatcher.service.js';
import { translationsByKey } from '../../../shared/transformers/translation.transformer.js';
import { TranslationRepository } from '../repositories/translation.repository.js';
import { TranslationSnapshotRepository } from '../repositories/translation-snapshot.repository.js';
import { storedLocaleValues } from '../utils/translation.utils.js';

/**
 * Translations on the v1 APIs: the maps per stage and locale (translation_snapshots) for the CDN; the stored values, the
 * keys and the translation actions (create, update, delete by key) for the Management API. The caller has checked that
 * `locale` is one of the space's locales.
 */
@Injectable()
export class TranslationDeliveryService {
  constructor(
    private readonly translationRepository: TranslationRepository,
    private readonly translationSnapshotRepository: TranslationSnapshotRepository,
    private readonly webhookDispatcher: WebhookDispatcher,
    private readonly spaceLookupRepository: SpaceLookupRepository,
  ) {}

  findSpace(spaceId: string): Promise<SpaceWithLocales | undefined> {
    return this.spaceLookupRepository.findOne(spaceId);
  }

  /** The published map of a space locale; a locale published never (added since) gets the default locale's map. */
  async findPublished(spaceId: string, locale: string, defaultLocale: string): Promise<TranslationSnapshotEntity | undefined> {
    return (
      (await this.translationSnapshotRepository.findOne(spaceId, 'published', locale)) ??
      (locale !== defaultLocale ? await this.translationSnapshotRepository.findOne(spaceId, 'published', defaultLocale) : undefined)
    );
  }

  /** The draft map of a space locale, building every locale's when a write dropped them. */
  async findDraft(spaceId: string, locale: string): Promise<TranslationSnapshotEntity | undefined> {
    return (
      (await this.translationSnapshotRepository.findOne(spaceId, 'draft', locale)) ??
      (await this.translationSnapshotRepository.buildDrafts(spaceId)).find(it => it.locale === locale)
    );
  }

  /** The values stored for one locale, with no fallback filling: a key the locale has no value for is absent. */
  async storedValues(spaceId: string, locale: string): Promise<Record<string, string>> {
    return storedLocaleValues(translationsByKey(await this.translationRepository.findAllInByteOrder(spaceId)), locale);
  }

  /** Every key of the space, in byte order, whatever its form. */
  findKeys(spaceId: string): Promise<string[]> {
    return this.translationRepository.findKeysInByteOrder(spaceId);
  }

  /**
   * New keys with this locale's value, in one transaction; a key the space has is skipped. Keys outside the key rule
   * refuse the whole request (`invalidKeys`) before anything is written.
   */
  async create(
    spaceId: string,
    locale: string,
    values: Record<string, string>,
  ): Promise<TranslationActionResponse | { invalidKeys: string[] }> {
    const sent = Object.keys(values);
    const invalidKeys = sent.filter(key => !isTranslationKey(key));
    if (invalidKeys.length) return { invalidKeys };
    return this.answer(spaceId, 'created', sent, await this.translationRepository.insertKeys(spaceId, locale, values));
  }

  /** This locale's value of existing keys, whatever their form; an unknown key or an equal value is skipped. */
  async update(spaceId: string, locale: string, values: Record<string, string>): Promise<TranslationActionResponse> {
    return this.answer(
      spaceId,
      'updated',
      Object.keys(values),
      await this.translationRepository.updateLocaleByKeys(spaceId, locale, values),
    );
  }

  /** Whole keys, in every locale; an unknown key is skipped, a key listed twice counts once. */
  async remove(spaceId: string, keys: string[]): Promise<TranslationActionResponse> {
    const sent = [...new Set(keys)];
    return this.answer(spaceId, 'deleted', sent, await this.translationRepository.deleteByKeys(spaceId, sent));
  }

  /**
   * The answer, both lists in the order sent, and `translation.changed` (after commit, as an edit in the app) when
   * something was written.
   */
  private answer(spaceId: string, verb: 'created' | 'updated' | 'deleted', sent: string[], written: string[]): TranslationActionResponse {
    const done = new Set(written);
    const keys = sent.filter(key => done.has(key));
    const skipped = sent.filter(key => !done.has(key));
    if (keys.length) this.webhookDispatcher.dispatch(spaceId, WebhookEvent.TRANSLATION_CHANGED);
    const message = keys.length ? `${keys.length} ${keys.length === 1 ? 'key' : 'keys'} ${verb}` : `No keys ${verb}`;
    return { message, keys, skipped };
  }
}
