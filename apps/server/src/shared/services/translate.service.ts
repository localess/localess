import {
  DEEPL_SOURCE_SUPPORT_LOCALES,
  DEEPL_TARGET_SUPPORT_LOCALES,
  GCP_SOURCE_SUPPORT_LOCALES,
  GCP_TARGET_SUPPORT_LOCALES,
  isSameTranslationLanguage,
  toTranslationLocale,
  TranslateBatchResult,
  TranslateFormat,
  TranslateItem,
} from '@localess/shared';
import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, PreconditionFailedException } from '@nestjs/common';
import type { Translator } from 'deepl-node';

import { APP_CONFIG, type AppConfig } from '../../infra/config/config.js';
import { INTEGRATION_PROVIDERS, type IntegrationProviders } from '../integrations/integration-providers.js';
import { translateItems } from '../utils/translate-batch.js';
import { deeplTranslateOptions, googleMimeType } from '../utils/translate-format.utils.js';
import { IntegrationService, type ResolvedIntegration } from './integration.service.js';

/** A Google client with the project and location it translates in. */
type GoogleClient = Awaited<ReturnType<IntegrationProviders['google-translate']['client']>>;

/** 412: the request is fine, no translation provider is connected. */
const notConfigured = () =>
  new PreconditionFailedException(
    'Machine translation is not set up. Ask an admin to connect DeepL or Google in Admin → Settings → Integrations.',
  );

/** 424: no provider could serve the request (key, quota, API off, network). */
class ProviderError extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.FAILED_DEPENDENCY,
        error: 'Failed Dependency',
        message: 'Machine translation is unavailable. Ask an admin to check Admin → Settings → Integrations.',
      },
      HttpStatus.FAILED_DEPENDENCY,
    );
  }
}

/** 424: the provider works but refused these texts (an error of the request, not of the account): other texts may pass. */
class TextRefusedError extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.FAILED_DEPENDENCY,
        error: 'Failed Dependency',
        message: 'The translation provider could not translate this text.',
      },
      HttpStatus.FAILED_DEPENDENCY,
    );
  }
}

type TranslationId = 'deepl' | 'google-translate';
const TRANSLATION_IDS: TranslationId[] = ['deepl', 'google-translate'];
const NAMES: Record<TranslationId, string> = { deepl: 'DeepL', 'google-translate': 'Google Cloud Translation' };

/** The languages each provider takes, by direction. */
const SUPPORT: Record<TranslationId, { sources: Set<string>; targets: Set<string> }> = {
  deepl: { sources: DEEPL_SOURCE_SUPPORT_LOCALES, targets: DEEPL_TARGET_SUPPORT_LOCALES },
  'google-translate': { sources: GCP_SOURCE_SUPPORT_LOCALES, targets: GCP_TARGET_SUPPORT_LOCALES },
};

/** What a provider is sent for a space locale pair (`de-AT` → `de`, see `toTranslationLocale`), or undefined when it has no code for one of them. */
const codesFor = (id: TranslationId, source: string | null, target: string): { source: string | null; target: string } | undefined => {
  const sourceCode = source === null ? null : toTranslationLocale(source, SUPPORT[id].sources);
  const targetCode = toTranslationLocale(target, SUPPORT[id].targets);
  return sourceCode === undefined || targetCode === undefined ? undefined : { source: sourceCode, target: targetCode };
};

/**
 * Machine translation over the connected providers (`IntegrationService`, env or Admin → Settings): the primary for a pair
 * it supports, else the other one; a primary failing on its key, quota or network hands the request to the other.
 */
@Injectable()
export class TranslateService {
  /** One client per provider, rebuilt when its values change. */
  private readonly clients = new Map<TranslationId, { fingerprint: string; client: Promise<Translator | GoogleClient> }>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly integrationService: IntegrationService,
    @Inject(INTEGRATION_PROVIDERS) private readonly providers: IntegrationProviders,
  ) {}

  /** Throws 412 when no provider is connected: the UI keeps its Translate actions and explains this on use. */
  async requireProvider(): Promise<void> {
    if (this.config.translateStub) return;
    if (!(await this.connected()).length) throw notConfigured();
  }

  /**
   * The codes the connected providers translate from and to, for the web's Translate buttons: provider codes (`de`, `zh-TW`),
   * which the web matches to space locales with `toTranslationLocale`, as `translateBatch` does.
   */
  async translatableLocales(): Promise<{ sourceLocales: string[]; targetLocales: string[] }> {
    const ids = this.config.translateStub ? (['google-translate'] as TranslationId[]) : (await this.connected()).map(it => it.id);
    const sources = new Set(ids.flatMap(id => [...SUPPORT[id].sources]));
    const targets = new Set(ids.flatMap(id => [...SUPPORT[id].targets]));
    return { sourceLocales: [...sources].sort(), targetLocales: [...targets].sort() };
  }

  /** Same marker the emulator stub produced, valid for the format. */
  private stub(content: string, sourceLocale: string | null, targetLocale: string, format: TranslateFormat): string {
    return format === 'html'
      ? `${content}<p><em>${sourceLocale} -&gt; ${targetLocale}</em></p>`
      : `${content} : ${sourceLocale} -> ${targetLocale}`;
  }

  /**
   * Many strings in one provider round-trip, results in input order. `sourceLocale` null = auto-detect. `failed` holds the
   * providers that already failed in this request (a batch skips them for its remaining chunks).
   */
  async translateBatch(
    contents: string[],
    sourceLocale: string | null,
    targetLocale: string,
    format: TranslateFormat = 'text',
    failed: Set<TranslationId> = new Set(),
  ): Promise<string[]> {
    if (!contents.length) return [];
    if (this.config.translateStub) return contents.map(content => this.stub(content, sourceLocale, targetLocale, format));
    const connected = await this.connected();
    if (!connected.length) throw notConfigured();
    const candidates = connected.flatMap(it => {
      const codes = codesFor(it.id, sourceLocale, targetLocale);
      return codes ? [{ provider: it, codes }] : [];
    });
    if (!candidates.length) {
      const sourceKnown = !sourceLocale || connected.some(it => toTranslationLocale(sourceLocale, SUPPORT[it.id].sources) !== undefined);
      throw new BadRequestException(
        sourceKnown ? `Unsupported target locale : '${targetLocale}'` : `Unsupported source locale : '${sourceLocale}'`,
      );
    }
    // One language in one script (en-US → en-GB): nothing to translate, and Google refuses the pair.
    if (sourceLocale && isSameTranslationLanguage(sourceLocale, targetLocale)) return contents;
    for (const { provider, codes } of candidates) {
      if (failed.has(provider.id)) continue;
      try {
        const result = await this.call(provider, contents, codes.source, codes.target, format);
        await this.integrationService.recordOutcome(provider.id, { ok: true });
        return result;
      } catch (error) {
        const kind = this.providers[provider.id].classify(error);
        if (kind === 'other') throw new TextRefusedError();
        failed.add(provider.id);
        if (kind === 'auth') await this.record(provider.id, 'auth', `${NAMES[provider.id]} rejected the key during a translation.`);
        if (kind === 'quota') await this.record(provider.id, 'quota', `${NAMES[provider.id]}'s quota is used up.`);
      }
    }
    throw new ProviderError();
  }

  async translate(content: string, sourceLocale: string | null, targetLocale: string, format: TranslateFormat = 'text'): Promise<string> {
    return (await this.translateBatch([content], sourceLocale, targetLocale, format))[0] ?? '';
  }

  /**
   * Grouped by format, chunked to the provider cap; a failing chunk only fails its own items. Throws when nothing was
   * translated and more texts would not be either (no provider can serve the request, or none takes the pair).
   */
  async translateItems(items: TranslateItem[], sourceLocale: string, targetLocale: string): Promise<TranslateBatchResult> {
    await this.requireProvider();
    const failed = new Set<TranslationId>();
    let stopped: Error | undefined;
    const result = await translateItems(items, sourceLocale, targetLocale, async (contents, source, target, format) => {
      try {
        return await this.translateBatch(contents, source, target, format, failed);
      } catch (error) {
        if (error instanceof Error && !(error instanceof TextRefusedError)) stopped ??= error;
        throw error;
      }
    });
    if (stopped && !result.items.length) throw stopped;
    return result;
  }

  /** The connected translation providers, the primary first. */
  private async connected(): Promise<(ResolvedIntegration & { id: TranslationId })[]> {
    const primary = (await this.integrationService.translatePrimary()).value;
    const resolved = await Promise.all(TRANSLATION_IDS.map(id => this.integrationService.resolve(id)));
    return resolved
      .filter((it): it is ResolvedIntegration & { id: TranslationId } => it !== undefined)
      .sort((a, b) => Number(b.id === primary) - Number(a.id === primary));
  }

  private record(id: TranslationId, reason: 'auth' | 'quota', message: string): Promise<void> {
    return this.integrationService.recordOutcome(id, { ok: false, reason, message });
  }

  /** `sourceLocale` and `targetLocale` are the provider's codes (`codesFor`), not space locales. */
  private async call(
    provider: ResolvedIntegration & { id: TranslationId },
    contents: string[],
    sourceLocale: string | null,
    targetLocale: string,
    format: TranslateFormat,
  ): Promise<string[]> {
    if (provider.id === 'deepl') {
      const deepl = (await this.client(provider)) as Translator;
      const results = await deepl.translateText(contents, sourceLocale as never, targetLocale as never, deeplTranslateOptions(format));
      return results.map(it => it.text);
    }
    const google = (await this.client(provider)) as GoogleClient;
    const [response] = await google.client.translateText({
      parent: `projects/${google.projectId}/locations/${google.location}`,
      contents,
      mimeType: googleMimeType(format),
      sourceLanguageCode: sourceLocale ?? undefined,
      targetLanguageCode: targetLocale,
    });
    return (response.translations ?? []).map(it => it.translatedText || '');
  }

  private client(provider: ResolvedIntegration & { id: TranslationId }): Promise<Translator | GoogleClient> {
    const fingerprint = JSON.stringify(provider.values);
    const cached = this.clients.get(provider.id);
    if (cached?.fingerprint === fingerprint) return cached.client;
    const client: Promise<Translator | GoogleClient> =
      provider.id === 'deepl'
        ? this.providers.deepl.translator(provider.values['apiKey'] ?? '')
        : this.providers['google-translate'].client(provider.values);
    this.clients.set(provider.id, { fingerprint, client });
    client.catch(() => this.clients.delete(provider.id));
    return client;
  }
}
