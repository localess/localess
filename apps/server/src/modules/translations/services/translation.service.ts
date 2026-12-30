import {
  comparePlaceholders,
  isTranslationKey,
  type NestedTranslations,
  nestTranslations,
  type Page,
  TRANSLATE_REQUEST_LENGTH,
  TRANSLATE_STEP_SIZE,
  type Translation,
  type TranslationCreate,
  type TranslationExportQuery,
  type TranslationImport,
  type TranslationImportCheck,
  type TranslationImportCheckResult,
  type TranslationImportResult,
  type TranslationLocaleUpdate,
  type TranslationNode,
  type TranslationNodePageable,
  type TranslationPageable,
  type TranslationRename,
  type TranslationTranslate,
  type TranslationTranslateResult,
  type TranslationUpdate,
  WebhookEvent,
} from '@localess/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import type { SpaceWithLocales } from '../../../shared/entities/space.entity.js';
import { SpaceLookupRepository } from '../../../shared/repositories/space-lookup.repository.js';
import { TranslateService } from '../../../shared/services/translate.service.js';
import { WebhookDispatcher } from '../../../shared/services/webhook-dispatcher.service.js';
import { toTranslation, translationsByKey } from '../../../shared/transformers/translation.transformer.js';
import { toFileName } from '../../../shared/utils/file-name.js';
import { toPage } from '../../../shared/utils/paging.js';
import { TranslationRepository } from '../repositories/translation.repository.js';
import { TranslationSnapshotRepository } from '../repositories/translation-snapshot.repository.js';

/** Values are written only for the space's locales (removing one is allowed for any locale). */
function requireSpaceLocales(space: SpaceWithLocales, localeIds: string[]): void {
  const unknown = localeIds.filter(id => !space.spaceLocales.some(it => it.localeId === id));
  if (unknown.length) throw new BadRequestException(`Not in space locales: ${unknown.join(', ')}`);
}

/**
 * Translation keys of a space for the app. Routes use the UUID; `key` is the translation key, unique per space. Every
 * write fires `translation.changed` after commit (the repository drops the draft maps in the write's transaction, so
 * the next draft request builds them again).
 */
@Injectable()
export class TranslationService {
  constructor(
    private readonly translationRepository: TranslationRepository,
    private readonly translationSnapshotRepository: TranslationSnapshotRepository,
    private readonly spaceLookupRepository: SpaceLookupRepository,
    private readonly translateService: TranslateService,
    private readonly webhookDispatcher: WebhookDispatcher,
  ) {}

  /**
   * One locale's draft values as `{ key: value }` (keys in byte order, those without a value left out), for a download
   * named after the space. `nested`: by the dots of the keys; a key that is also a group is left out (`nestTranslations`).
   */
  async exportLocale(
    spaceId: string,
    locale: string,
    { format, missing }: TranslationExportQuery,
  ): Promise<{ filename: string; values: Record<string, string> | NestedTranslations }> {
    const space = await this.requireSpace(spaceId);
    if (!space.spaceLocales.some(it => it.localeId === locale))
      throw new BadRequestException(`Locale ${locale} is not in the space locales.`);
    const values: Record<string, string> = {};
    for (const row of await this.translationRepository.findAllInByteOrder(spaceId)) {
      const value = row.locales[locale];
      if (value || missing) values[row.key] = value || '';
    }
    return { filename: `${toFileName(space.name)}-${locale}.json`, values: format === 'nested' ? nestTranslations(values).nested : values };
  }

  /**
   * What importing these texts would change: keys with another text, keys without one, keys to create, and those that can't
   * be: they break the key rule. Names the texts whose placeholders are not those of the original. Writes nothing; the space can change before the import, which decides again.
   */
  async checkImport(spaceId: string, input: TranslationImportCheck): Promise<TranslationImportCheckResult> {
    const space = await this.requireSpace(spaceId);
    requireSpaceLocales(space, [input.locale]);
    const current = await this.translationRepository.findLocaleValues(spaceId, input.locale);
    const originals =
      space.defaultLocaleId === input.locale ? current : await this.translationRepository.findLocaleValues(spaceId, space.defaultLocaleId);
    const result: TranslationImportCheckResult = { changed: [], added: [], created: [], placeholders: [], invalid: [] };
    for (const [key, text] of Object.entries(input.values)) {
      const value = current.get(key);
      if (value === undefined) (isTranslationKey(key) ? result.created : result.invalid).push(key);
      else if (!value) result.added.push(key);
      else if (value !== text) result.changed.push({ key, value });
      const original = value !== text && originals.get(key);
      const difference = original ? comparePlaceholders(original, text) : undefined;
      if (difference) result.placeholders.push({ key, ...difference });
    }
    return result;
  }

  /**
   * One locale's texts, all or none: keys the space doesn't have are created, and a key with another text gets the new one
   * only with `replace`. Nothing is deleted. Refused with the new keys that break the key rule.
   */
  async import(spaceId: string, input: TranslationImport): Promise<TranslationImportResult> {
    requireSpaceLocales(await this.requireSpace(spaceId), [input.locale]);
    const current = await this.translationRepository.findLocaleValues(spaceId, input.locale);
    const invalid = Object.keys(input.values).filter(key => !current.has(key) && !isTranslationKey(key));
    if (invalid.length) throw new BadRequestException(`Invalid translation keys: ${invalid.join(', ')}`);
    const result = await this.translationRepository.importLocale(spaceId, input.locale, input.values, input.replace);
    return result.added || result.replaced ? this.changed(spaceId, result) : result;
  }

  /** One page of the list, filtered; by key unless sorted otherwise. */
  async findAll(spaceId: string, query: TranslationPageable): Promise<Page<Translation>> {
    const localeIds = (await this.requireSpace(spaceId)).spaceLocales.map(it => it.localeId);
    const [rows, total] = await Promise.all([
      this.translationRepository.findPage(spaceId, query, localeIds),
      this.translationRepository.findPageCount(spaceId, query, localeIds),
    ]);
    return toPage(rows, total, query, toTranslation);
  }

  /**
   * One level of the tree below `parent` (none: the top), from the keys matching the filter: each node with the
   * translation whose key it is (if any) and how many matching keys lie below it.
   */
  async findNodes(spaceId: string, query: TranslationNodePageable): Promise<Page<TranslationNode>> {
    const localeIds = (await this.requireSpace(spaceId)).spaceLocales.map(it => it.localeId);
    const { rows, total } = await this.translationRepository.findNodes(spaceId, query, localeIds);
    const prefix = query.parent ? `${query.parent}.` : '';
    const keys = translationsByKey(
      await this.translationRepository.findByKeys(
        spaceId,
        rows.filter(it => it.isKey).map(it => prefix + it.name),
      ),
    );
    const nodes: TranslationNode[] = rows.map(row => {
      const path = prefix + row.name;
      const translation = row.isKey ? keys.get(path) : undefined;
      return { name: row.name, path, children: row.children, ...(translation ? { translation } : {}) };
    });
    return { items: nodes, page: query.page, size: query.size, total };
  }

  /** Every label of the space's translations (the filter's choices). */
  async findLabels(spaceId: string): Promise<string[]> {
    await this.requireSpace(spaceId);
    return this.translationRepository.findLabels(spaceId);
  }

  async findOne(spaceId: string, translationId: string): Promise<Translation> {
    await this.requireSpace(spaceId);
    return this.findTranslation(spaceId, translationId);
  }

  async create(spaceId: string, input: TranslationCreate): Promise<Translation> {
    requireSpaceLocales(await this.requireSpace(spaceId), Object.keys(input.locales));
    const translationId = await this.translationRepository.create(spaceId, {
      ...input,
      labels: input.labels?.length ? input.labels : null,
      description: input.description || null,
    });
    return this.changed(spaceId, await this.findTranslation(spaceId, translationId));
  }

  async update(spaceId: string, translationId: string, input: TranslationUpdate): Promise<Translation> {
    await this.requireTranslation(spaceId, translationId);
    await this.translationRepository.update(spaceId, translationId, {
      labels: input.labels?.length ? input.labels : null,
      description: input.description || null,
    });
    return this.changed(spaceId, await this.findTranslation(spaceId, translationId));
  }

  /** One locale's value, for a locale of the space; an empty string removes it (for any locale: leftovers of a removed locale). */
  async updateLocale(spaceId: string, translationId: string, localeId: string, input: TranslationLocaleUpdate): Promise<Translation> {
    const space = await this.requireTranslation(spaceId, translationId);
    if (input.value) requireSpaceLocales(space, [localeId]);
    await this.translationRepository.updateLocale(spaceId, translationId, localeId, input.value);
    return this.changed(spaceId, await this.findTranslation(spaceId, translationId));
  }

  /**
   * One step of Translate Locale: machine-translates the next keys with a source value and (unless `overwrite`) no target
   * value, and saves them. The browser asks for one step after the other (`next`), so nothing runs without it, and what
   * a step saved stays. At most `TRANSLATE_STEP_SIZE` keys, and no more text than one provider request takes. Throws when
   * no provider can serve it (412, 424); a key it could not translate is in `failed` and the next step goes on after it.
   */
  async translate(spaceId: string, input: TranslationTranslate): Promise<TranslationTranslateResult> {
    const space = await this.requireSpace(spaceId);
    requireSpaceLocales(space, [input.sourceLocale, input.targetLocale]);
    await this.translateService.requireProvider();
    const { sourceLocale, targetLocale, overwrite } = input;
    const rows = await this.translationRepository.findTranslatable(spaceId, input, TRANSLATE_STEP_SIZE);
    let length = 0;
    const step = rows.filter((row, i) => (length += row.locales[sourceLocale].length) <= TRANSLATE_REQUEST_LENGTH || i === 0);
    if (!step.length) return { translated: 0, failed: [], placeholders: [], processed: 0, remaining: 0 };

    const result = await this.translateService.translateItems(
      step.map(row => ({ id: row.id, content: row.locales[sourceLocale] })),
      sourceLocale,
      targetLocale,
    );
    const keyOf = new Map(step.map(row => [row.id, row.key]));
    const originalOf = new Map(targetLocale === space.defaultLocaleId ? [] : step.map(row => [row.id, row.locales[space.defaultLocaleId]]));
    const translated = result.items.filter(it => it.content);
    const failed = [
      ...result.failed,
      ...result.items.filter(it => !it.content).map(it => ({ id: it.id, reason: 'The provider answered no text.' })),
    ];
    const saved = new Set(
      await this.translationRepository.updateLocaleValues(
        spaceId,
        targetLocale,
        translated.map(it => ({ id: it.id, key: keyOf.get(it.id)!, value: it.content })),
        !overwrite,
      ),
    );
    if (saved.size) this.webhookDispatcher.dispatchLater(spaceId, WebhookEvent.TRANSLATION_CHANGED);

    const after = step[step.length - 1].id;
    const remaining = await this.translationRepository.findTranslatableCount(spaceId, { ...input, after });
    return {
      translated: saved.size,
      failed: failed.map(it => ({ key: keyOf.get(it.id)!, reason: it.reason })),
      placeholders: translated.flatMap(it => {
        // Not one that kept a value typed meanwhile.
        const original = saved.has(it.id) ? originalOf.get(it.id) : undefined;
        const difference = original ? comparePlaceholders(original, it.content) : undefined;
        return difference ? [{ key: keyOf.get(it.id)!, ...difference }] : [];
      }),
      processed: step.length,
      remaining,
      ...(remaining ? { next: after } : {}),
    };
  }

  /** Changes the key; the id stays. */
  async rename(spaceId: string, translationId: string, input: TranslationRename): Promise<Translation> {
    await this.requireTranslation(spaceId, translationId);
    await this.translationRepository.update(spaceId, translationId, { key: input.key });
    return this.changed(spaceId, await this.findTranslation(spaceId, translationId));
  }

  async remove(spaceId: string, translationId: string): Promise<void> {
    await this.requireTranslation(spaceId, translationId);
    await this.translationRepository.delete(spaceId, translationId);
    this.changed(spaceId, undefined);
  }

  /** Removes every key (the published maps stay until the next publish, as before). */
  async removeAll(spaceId: string): Promise<void> {
    await this.requireSpace(spaceId);
    await this.translationRepository.deleteAll(spaceId);
    this.changed(spaceId, undefined);
  }

  /**
   * The published map of every locale, filled from the default locale; the new `built_at` is the published cv. Publishing an empty space is allowed and serves `{}`.
   */
  async publish(spaceId: string): Promise<void> {
    await this.requireSpace(spaceId);
    await this.translationSnapshotRepository.publish(spaceId);
    this.webhookDispatcher.dispatch(spaceId, WebhookEvent.TRANSLATION_PUBLISHED);
  }

  /** After a committed write: `translation.changed`. */
  private changed<T>(spaceId: string, result: T): T {
    this.webhookDispatcher.dispatch(spaceId, WebhookEvent.TRANSLATION_CHANGED);
    return result;
  }

  /** The space, then the translation: "Space not found" comes before "Translation not found". */
  private async requireTranslation(spaceId: string, translationId: string): Promise<SpaceWithLocales> {
    const space = await this.requireSpace(spaceId);
    await this.findTranslation(spaceId, translationId);
    return space;
  }

  /** The translation alone, the space already checked (a read, or the re-read after a write). */
  private async findTranslation(spaceId: string, translationId: string): Promise<Translation> {
    const entity = await this.translationRepository.findOne(spaceId, translationId);
    if (!entity) throw new NotFoundException('Translation not found');
    return toTranslation(entity);
  }

  /** The space with its locales; a 404 when there is none. */
  private async requireSpace(spaceId: string): Promise<SpaceWithLocales> {
    const space = await this.spaceLookupRepository.findOne(spaceId);
    if (!space) throw new NotFoundException('Space not found');
    return space;
  }
}
