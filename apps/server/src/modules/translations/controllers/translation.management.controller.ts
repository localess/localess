import { zTranslationKeysDelete, zTranslationValuesCreate, zTranslationValuesUpdate } from '@localess/shared/zod';
import { Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ManagementToken } from '../../../auth/token-auth.decorators.js';
import { MANAGEMENT_SPACE_ROUTE } from '../../../infra/http/v1/api-paths.js';
import { Params } from '../../../infra/http/v1/v1-request.js';
import { bodyIssues, sendV1Error } from '../../../infra/http/v1/v1-response.js';
import { TranslationDeliveryService } from '../services/translation-delivery.service.js';

const NO_STORE = 'no-store';

/** A request schema of `@localess/shared/zod`, as far as `parse` uses it (a controller imports no zod). */
type BodySchema<T> = {
  safeParse(body: unknown): { success: true; data: T } | { success: false; error: Parameters<typeof bodyIssues>[0] };
};

/**
 * Translations on the Management API (`Authorization: Bearer` with a management token): what is stored (one locale's
 * values, every key) and the translation actions, one operation each by explicit keys. The CLI compares a file with the
 * reads and sends the keys it plans to change; there is no server-side dry run. Every answer is `no-store`; every POST
 * answers 200 (not Nest's default 201: what the CLI expects).
 */
@ManagementToken()
@Controller(MANAGEMENT_SPACE_ROUTE)
export class TranslationManagementController {
  constructor(private readonly translationDeliveryService: TranslationDeliveryService) {}

  /** Every key of the space, in byte order, whatever its form. (A fixed segment: Fastify matches it before `:locale`.) */
  @Get('translations/keys')
  async translationKeys(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { spaceId } = request.params as Params;
    if (!(await this.translationDeliveryService.findSpace(spaceId))) {
      sendV1Error(reply, 404, 'not-found', 'Not found', { cacheControl: NO_STORE });
      return;
    }
    void reply.header('cache-control', NO_STORE).send(await this.translationDeliveryService.findKeys(spaceId));
  }

  /**
   * The values stored for one locale, with no fallback filling: a key with no or an empty value in it is absent. Any
   * query parameter (`version` included) is ignored.
   */
  @Get('translations/:locale')
  async translationValues(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { spaceId, locale } = request.params as Params;
    if (!(await this.checkLocale(reply, spaceId, locale, true))) return;
    void reply.header('cache-control', NO_STORE).send(await this.translationDeliveryService.storedValues(spaceId, locale));
  }

  /** New keys with this locale's value; existing keys are skipped. */
  @Post('translations/:locale/create')
  @HttpCode(200)
  async createTranslations(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { spaceId, locale } = request.params as Params;
    const body = this.parse(reply, zTranslationValuesCreate, request.body);
    if (!body || !(await this.checkLocale(reply, spaceId, locale))) return;
    const result = await this.translationDeliveryService.create(spaceId, locale, body.values);
    if ('invalidKeys' in result) {
      sendV1Error(reply, 400, 'invalid-argument', 'Invalid translation keys', {
        details: { keys: result.invalidKeys },
        cacheControl: NO_STORE,
      });
      return;
    }
    void reply.header('cache-control', NO_STORE).send(result);
  }

  /** This locale's value of existing keys; unknown keys and equal values are skipped. */
  @Post('translations/:locale/update')
  @HttpCode(200)
  async updateTranslations(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { spaceId, locale } = request.params as Params;
    const body = this.parse(reply, zTranslationValuesUpdate, request.body);
    if (!body || !(await this.checkLocale(reply, spaceId, locale))) return;
    void reply.header('cache-control', NO_STORE).send(await this.translationDeliveryService.update(spaceId, locale, body.values));
  }

  /** Whole keys, in every locale; unknown keys are skipped. */
  @Post('translations/delete')
  @HttpCode(200)
  async deleteTranslations(@Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const { spaceId } = request.params as Params;
    const body = this.parse(reply, zTranslationKeysDelete, request.body);
    if (!body) return;
    void reply.header('cache-control', NO_STORE).send(await this.translationDeliveryService.remove(spaceId, body.keys));
  }

  /** The body, or `undefined` once a 400 is sent. */
  private parse<T>(reply: FastifyReply, schema: BodySchema<T>, body: unknown): T | undefined {
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;
    sendV1Error(reply, 400, 'invalid-argument', 'Bad request body', { details: bodyIssues(parsed.error), cacheControl: NO_STORE });
    return undefined;
  }

  /**
   * Whether `locale` is one of the space's locales, or `false` once a 400 is sent (a 404 for an unknown space when
   * `notFound`: the reads answer it; the writes answer 400 as the push did).
   */
  private async checkLocale(reply: FastifyReply, spaceId: string, locale: string, notFound = false): Promise<boolean> {
    const space = await this.translationDeliveryService.findSpace(spaceId);
    if (!space && notFound) {
      sendV1Error(reply, 404, 'not-found', 'Not found', { cacheControl: NO_STORE });
      return false;
    }
    if (!space?.spaceLocales.some(it => it.localeId === locale)) {
      sendV1Error(reply, 400, 'invalid-argument', 'Locale not supported by this space', {
        details: `Locale ${locale} is not in space locales`,
        cacheControl: NO_STORE,
      });
      return false;
    }
    return true;
  }
}
