import {
  ANY_ROLE,
  CONTENT_WRITERS,
  DEVELOPERS,
  type NestedTranslations,
  type Page,
  SPACE_ADMINS,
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
} from '@localess/shared';
import {
  zTranslationCreate,
  zTranslationExportQuery,
  zTranslationImport,
  zTranslationImportCheck,
  zTranslationLocaleUpdate,
  zTranslationNodePageable,
  zTranslationPageable,
  zTranslationRename,
  zTranslationTranslate,
  zTranslationUpdate,
} from '@localess/shared/zod';
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { RequireRole } from '../../../auth/decorators.js';
import { buildContentDisposition } from '../../../infra/http/content-disposition.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import { TranslationService } from '../services/translation.service.js';

/**
 * Translation keys of a space. `:translationId` is the UUID; `key` is the translation key. Every route checks the space
 * first (404 "Space not found" before "Translation not found").
 */
@Controller('api/app/spaces/:spaceId/translations')
export class TranslationController {
  constructor(private readonly translationService: TranslationService) {}

  /** One page of the list: `?page=&size=&sort=&direction=`, and the filter (`search`, `key`, `locale`, `label`, `status`, `localeStatus`). */
  @Get()
  @RequireRole(ANY_ROLE)
  findAll(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Query({ schema: zTranslationPageable }) query: TranslationPageable,
  ): Promise<Page<Translation>> {
    return this.translationService.findAll(spaceId, query);
  }

  /** One level of the tree: `?parent=` (none: the top level), the same filter, paged. */
  @Get('nodes')
  @RequireRole(ANY_ROLE)
  findNodes(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Query({ schema: zTranslationNodePageable }) query: TranslationNodePageable,
  ): Promise<Page<TranslationNode>> {
    return this.translationService.findNodes(spaceId, query);
  }

  /** Every label of the space's translations. */
  @Get('labels')
  @RequireRole(ANY_ROLE)
  findLabels(@Param('spaceId', UuidParamPipe) spaceId: string): Promise<string[]> {
    return this.translationService.findLabels(spaceId);
  }

  /** One locale's draft values as a JSON download: `{ key: value }`, or nested by the dots of the keys (`?format=nested`). */
  @Get('export/:locale')
  @RequireRole(DEVELOPERS)
  async exportLocale(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('locale') locale: string,
    @Query({ schema: zTranslationExportQuery }) query: TranslationExportQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Record<string, string> | NestedTranslations> {
    const { filename, values } = await this.translationService.exportLocale(spaceId, locale, query.format);
    void reply.header('content-disposition', buildContentDisposition(filename, true)).header('cache-control', 'private, no-store');
    return values;
  }

  /** What importing one locale's texts would change; writes nothing. */
  @Post('import/check')
  @HttpCode(200)
  @RequireRole(DEVELOPERS)
  checkImport(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Body({ schema: zTranslationImportCheck }) body: TranslationImportCheck,
  ): Promise<TranslationImportCheckResult> {
    return this.translationService.checkImport(spaceId, body);
  }

  /** One locale's texts, all or none; nothing is deleted. */
  @Post('import')
  @HttpCode(200)
  @RequireRole(DEVELOPERS)
  import(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Body({ schema: zTranslationImport }) body: TranslationImport,
  ): Promise<TranslationImportResult> {
    return this.translationService.import(spaceId, body);
  }

  @Get(':translationId')
  @RequireRole(ANY_ROLE)
  findOne(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('translationId', UuidParamPipe) translationId: string,
  ): Promise<Translation> {
    return this.translationService.findOne(spaceId, translationId);
  }

  @Post()
  @RequireRole(CONTENT_WRITERS)
  create(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Body({ schema: zTranslationCreate }) body: TranslationCreate,
  ): Promise<Translation> {
    return this.translationService.create(spaceId, body);
  }

  @Patch(':translationId')
  @RequireRole(CONTENT_WRITERS)
  update(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('translationId', UuidParamPipe) translationId: string,
    @Body({ schema: zTranslationUpdate }) body: TranslationUpdate,
  ): Promise<Translation> {
    return this.translationService.update(spaceId, translationId, body);
  }

  @Put(':translationId/locales/:localeId')
  @RequireRole(CONTENT_WRITERS)
  updateLocale(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('translationId', UuidParamPipe) translationId: string,
    @Param('localeId') localeId: string,
    @Body({ schema: zTranslationLocaleUpdate }) body: TranslationLocaleUpdate,
  ): Promise<Translation> {
    return this.translationService.updateLocale(spaceId, translationId, localeId, body);
  }

  @Put(':translationId/key')
  @RequireRole(CONTENT_WRITERS)
  rename(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('translationId', UuidParamPipe) translationId: string,
    @Body({ schema: zTranslationRename }) body: TranslationRename,
  ): Promise<Translation> {
    return this.translationService.rename(spaceId, translationId, body);
  }

  @Delete(':translationId')
  @HttpCode(204)
  @RequireRole(CONTENT_WRITERS)
  async remove(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('translationId', UuidParamPipe) translationId: string,
  ): Promise<void> {
    await this.translationService.remove(spaceId, translationId);
  }

  @Delete()
  @HttpCode(204)
  @RequireRole(SPACE_ADMINS)
  async removeAll(@Param('spaceId', UuidParamPipe) spaceId: string): Promise<void> {
    await this.translationService.removeAll(spaceId);
  }

  /** One step of Translate Locale: the next keys translated and saved. The browser goes on with `after` = `next`. */
  @Post('translate')
  @HttpCode(200)
  @RequireRole(CONTENT_WRITERS)
  translate(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Body({ schema: zTranslationTranslate }) body: TranslationTranslate,
  ): Promise<TranslationTranslateResult> {
    return this.translationService.translate(spaceId, body);
  }

  @Post('publish')
  @HttpCode(204)
  @RequireRole(CONTENT_WRITERS)
  async publish(@Param('spaceId', UuidParamPipe) spaceId: string): Promise<void> {
    await this.translationService.publish(spaceId);
  }
}
