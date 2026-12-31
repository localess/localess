import { DESCRIPTION_MAX_LENGTH } from '@localess/shared';
import { Injectable } from '@nestjs/common';

import { newUuid } from '../../../infra/database/id.js';
import { TranslationImportRepository } from '../repositories/translation-import.repository.js';
import { obj, str, strings, timestamps } from '../utils/firebase-docs.js';
import type { ImportStage } from '../utils/firebase-import.utils.js';
import { clipped, validLabels } from '../utils/text-limits.js';

/**
 * Stage 6: the translations, page by page, progress saved after each. Translations are plain text: a Firebase `type`
 * (PLURAL, ARRAY) is dropped and its value kept as the text it was stored as. A label the app refuses is dropped and a
 * long description cut, each with a warning, as for schemas.
 */
@Injectable()
export class TranslationImportService {
  constructor(private readonly translationImportRepository: TranslationImportRepository) {}

  /** Answers the count. */
  async import(stage: ImportStage): Promise<number> {
    let translationCount = 0;
    for await (const page of stage.client.pages(stage.sourceSpaceId, 'translations')) {
      await this.translationImportRepository.insertMany(
        page.map(doc => {
          const warn = (warning: string) => stage.warn(`${doc.id}: ${warning}`);
          const labels = validLabels(strings(doc['labels']), warn);
          return {
            id: newUuid(timestamps(doc).createdAt),
            spaceId: stage.spaceId,
            key: doc.id,
            locales: obj<Record<string, string>>(doc['locales']) ?? {},
            labels: labels?.length ? labels : null,
            description: clipped(str(doc['description']), 'description', DESCRIPTION_MAX_LENGTH, warn),
            ...timestamps(doc),
          };
        }),
      );
      translationCount += page.length;
      await stage.progress(translationCount);
    }
    return translationCount;
  }
}
