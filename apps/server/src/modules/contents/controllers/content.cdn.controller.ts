import { ContentDocumentApi, ContentKind, TokenType } from '@localess/shared';
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { CurrentToken } from '../../../auth/request-context.js';
import { CdnToken } from '../../../auth/token-auth.decorators.js';
import type { ApiToken } from '../../../auth/utils/api-token.js';
import { CDN_SPACE_ROUTES, cdnBase } from '../../../infra/http/v1/api-paths.js';
import { publicCache, TEN_MINUTES } from '../../../infra/http/v1/cache-control.js';
import { readQueryFlags } from '../../../infra/http/v1/query-flag.js';
import {
  assertOneOf,
  identifySpaceLocale,
  isDraft,
  needsRedirect,
  Params,
  Query,
  redirectToVersion,
  requireV1Space,
  sendJson,
} from '../../../infra/http/v1/v1-request.js';
import { q, sendV1Error } from '../../../infra/http/v1/v1-response.js';
import type { SpaceWithLocales } from '../../../shared/entities/space.entity.js';
import { ContentDeliveryService } from '../services/content-delivery.service.js';

const TEN_MINUTE_CACHE = publicCache(TEN_MINUTES);
/** The 404 of a document with nothing to serve in the requested version (no snapshot in the locale or the default one). */
const CONTENT_NOT_FOUND = 'Content not found';
const NOT_PUBLISHED =
  'This document has no published version (or does not exist). Publish it, or read version=draft with a preview token. ' +
  'This answer is cached for 10 minutes.';
const NO_DOCUMENT = 'This document does not exist.';
const LINK_KINDS = [ContentKind.DOCUMENT, ContentKind.FOLDER] as const;
const RESOLVE_FLAGS = ['resolveReference', 'resolveLink', 'resolveAsset'] as const;
type ResolveFlags = Record<(typeof RESOLVE_FLAGS)[number], boolean>;

/**
 * Content on the CDN API (`?token=` with a public or preview token, checked by `@CdnToken`; cached behind `cv`): links, documents by slug or id, with optional
 * reference/link/asset resolution. Ported from functions/src/v1/cdn.ts; URLs, query parameters, status codes,
 * bodies and Cache-Control values are unchanged. The documents of a space answer to one `cv` per version (an answer can
 * hold others), a links list to its own; `/links` lists published documents only, unless `version=draft` is given.
 */
@CdnToken({
  published: TokenType.PUBLIC,
  draft: TokenType.PREVIEW,
  reason: {
    published: 'Published content requires a public or preview token.',
    draft: 'This request asks for `version=draft`, which requires a preview token.',
  },
})
@Controller(CDN_SPACE_ROUTES)
export class ContentCdnController {
  constructor(private readonly contentDeliveryService: ContentDeliveryService) {}

  @Get('links')
  async links(@Req() request: FastifyRequest, @Res() reply: FastifyReply, @CurrentToken() token: ApiToken): Promise<void> {
    const { spaceId } = request.params as Params;
    const { parentSlug, cv, version, token: tokenId } = request.query as Query;
    const { excludeChildren } = readQueryFlags(request.query as Query, ['excludeChildren']);
    // Sites on a 4.x SDK send `DOCUMENT` / `FOLDER`: kinds are lower case since 5.0, and the old spelling still filters
    // (the redirect then names the lower-case one, so both share one cached URL).
    const kind = (request.query as Query).kind?.toLowerCase();
    // A misspelt kind used to return the whole list, unfiltered.
    assertOneOf('kind', kind, LINK_KINDS);

    const space = await this.contentDeliveryService.findSpace(spaceId);
    if (!requireV1Space(reply, space)) return;
    const { links, builtAt } = await this.contentDeliveryService.findLinks(spaceId, version, {
      parentSlug,
      excludeChildren,
      kind,
    });
    const current = builtAt.getTime();
    if (needsRedirect(cv, current)) {
      let url = `${cdnBase(request)}/spaces/${spaceId}/links?cv=${current}`;
      if (parentSlug !== undefined) url += `&parentSlug=${q(parentSlug)}`;
      if (excludeChildren) url += '&excludeChildren=true';
      if (kind) url += `&kind=${q(kind)}`;
      if (version) url += `&version=${q(version)}`;
      url += `&token=${q(tokenId)}`;
      redirectToVersion(reply, url, token);
      return;
    }
    sendJson(reply, links);
  }

  @Get('contents/slugs/*')
  async contentBySlug(@Req() request: FastifyRequest, @Res() reply: FastifyReply, @CurrentToken() token: ApiToken): Promise<void> {
    const params = request.params as Params;
    const { spaceId } = params;
    const fullSlug = params['*'] ?? '';
    const flags = readQueryFlags(request.query as Query, RESOLVE_FLAGS);

    const current = await this.contentDeliveryService.findDocumentsVersion(spaceId, (request.query as Query).version);
    const space = await this.contentDeliveryService.findSpace(spaceId);
    if (!requireV1Space(reply, space)) return;
    const contentId = await this.contentDeliveryService.findContentIdByFullSlug(spaceId, fullSlug);
    if (!contentId) {
      sendV1Error(reply, 404, 'not-found', 'Slug not found');
      return;
    }
    const path = `${cdnBase(request)}/spaces/${spaceId}/contents/slugs/${fullSlug.split('/').map(q).join('/')}`;
    await this.sendContent(request, reply, token, space, contentId, path, flags, current);
  }

  @Get('contents/:contentId')
  async contentById(@Req() request: FastifyRequest, @Res() reply: FastifyReply, @CurrentToken() token: ApiToken): Promise<void> {
    const { spaceId, contentId } = request.params as Params;
    const flags = readQueryFlags(request.query as Query, RESOLVE_FLAGS);

    const current = await this.contentDeliveryService.findDocumentsVersion(spaceId, (request.query as Query).version);
    const space = await this.contentDeliveryService.findSpace(spaceId);
    if (!requireV1Space(reply, space)) return;
    await this.sendContent(
      request,
      reply,
      token,
      space,
      contentId,
      `${cdnBase(request)}/spaces/${spaceId}/contents/${q(contentId)}`,
      flags,
      current,
    );
  }

  private async sendContent(
    request: FastifyRequest,
    reply: FastifyReply,
    token: ApiToken,
    space: SpaceWithLocales,
    contentId: string,
    path: string,
    { resolveReference, resolveLink, resolveAsset }: ResolveFlags,
    current: number,
  ): Promise<void> {
    const { cv, locale, version, token: tokenId } = request.query as Query;
    const actualLocale = identifySpaceLocale(space, locale);
    const found = await this.contentDeliveryService.findLocaleDocument(space, contentId, actualLocale, version);
    if (!found) {
      sendV1Error(reply, 404, 'not-found', CONTENT_NOT_FOUND, {
        details: isDraft(version) ? NO_DOCUMENT : NOT_PUBLISHED,
        cacheControl: TEN_MINUTE_CACHE,
      });
      return;
    }
    if (needsRedirect(cv, current)) {
      let url = `${path}?cv=${current}`;
      if (locale) url += `&locale=${q(locale)}`;
      if (version) url += `&version=${q(version)}`;
      url += `&token=${q(tokenId)}`;
      // One spelling per flag: a bare flag and `=true` share a cache entry, and `=false` is dropped.
      if (resolveReference) url += '&resolveReference=true';
      if (resolveLink) url += '&resolveLink=true';
      if (resolveAsset) url += '&resolveAsset=true';
      redirectToVersion(reply, url, token);
      return;
    }
    const { assets, links, references, ...rest } = found.document;
    const response: ContentDocumentApi = { ...rest };
    // A map asked for is there even when it is empty, so a page can tell "nothing to resolve" from "not asked for".
    if (resolveAsset) response.assets = await this.contentDeliveryService.resolveAssets(space.id, assets ?? []);
    if (resolveLink) response.links = await this.contentDeliveryService.resolveLinks(space.id, links ?? [], version);
    if (resolveReference) {
      response.references = await this.contentDeliveryService.resolveReferences(space.id, references ?? [], found.resolvedLocale, version);
    }
    sendJson(reply, response, found.resolvedLocale);
  }
}
