import {
  type Page,
  SPACE_ADMINS,
  type SpaceTokenCreate,
  type SpaceTokenPageable,
  type SpaceTokenUpdate,
  type Token,
} from '@localess/shared';
import { zSpaceTokenCreate, zSpaceTokenPageable, zSpaceTokenUpdate } from '@localess/shared/zod';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { CurrentUser } from '../../../auth/request-context.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import type { UserEntity } from '../../../shared/entities/user.entity.js';
import { SpaceTokenService } from '../services/space-token.service.js';

/**
 * A space's API tokens. Routes use the UUID `tokenId`; the value is `token`, which only this controller returns (to
 * space admins), for management tokens only once.
 */
@Controller('api/app/spaces/:spaceId/tokens')
@RequireRole(SPACE_ADMINS)
export class SpaceTokenController {
  constructor(private readonly spaceTokenService: SpaceTokenService) {}

  /** One page for Space Settings → Tokens: `?page=&size=&sort=&direction=` (Pageable), `?type=`, `?createdById=`, `?search=` (name or hint). */
  @Get()
  findAll(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Query({ schema: zSpaceTokenPageable }) query: SpaceTokenPageable,
  ): Promise<Page<Token>> {
    return this.spaceTokenService.findAll(spaceId, query);
  }

  @Get(':tokenId')
  findOne(@Param('spaceId', UuidParamPipe) spaceId: string, @Param('tokenId', UuidParamPipe) tokenId: string): Promise<Token> {
    return this.spaceTokenService.findOne(spaceId, tokenId);
  }

  @Post()
  create(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Body({ schema: zSpaceTokenCreate }) body: SpaceTokenCreate,
    @CurrentUser() user: UserEntity,
  ): Promise<Token> {
    return this.spaceTokenService.create(spaceId, body, user.id);
  }

  @Put(':tokenId')
  update(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('tokenId', UuidParamPipe) tokenId: string,
    @Body({ schema: zSpaceTokenUpdate }) body: SpaceTokenUpdate,
  ): Promise<Token> {
    return this.spaceTokenService.update(spaceId, tokenId, body);
  }

  @Post(':tokenId/regenerate')
  regenerate(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('tokenId', UuidParamPipe) tokenId: string,
    @CurrentUser() user: UserEntity,
  ): Promise<Token> {
    return this.spaceTokenService.regenerate(spaceId, tokenId, user.id);
  }

  @Delete(':tokenId')
  @HttpCode(204)
  async remove(@Param('spaceId', UuidParamPipe) spaceId: string, @Param('tokenId', UuidParamPipe) tokenId: string): Promise<void> {
    await this.spaceTokenService.remove(spaceId, tokenId);
  }
}
