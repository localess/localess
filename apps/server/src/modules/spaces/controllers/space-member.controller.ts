import {
  type Page,
  SPACE_ADMINS,
  type SpaceMemberCreate,
  type SpaceMemberPageable,
  type SpaceMemberUpdate,
  type User,
} from '@localess/shared';
import { zSpaceMemberCreate, zSpaceMemberPageable, zSpaceMemberUpdate } from '@localess/shared/zod';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';

import { RequireRole } from '../../../auth/decorators.js';
import { UuidParamPipe } from '../../../infra/http/uuid-param.pipe.js';
import { SpaceMemberService } from '../services/space-member.service.js';

/**
 * Who has access to a space, and with which role: Space Settings → Members. Space Admins give, change and take away roles
 * in their own space; accounts and global roles are Admin → Users (`UserController`).
 */
@Controller('api/app/spaces/:spaceId/members')
@RequireRole(SPACE_ADMINS)
export class SpaceMemberController {
  constructor(private readonly spaceMemberService: SpaceMemberService) {}

  /**
   * One page of the users with a global role (`role`) or one in this space (`spaceMembers`: only their row here):
   * `?page=&size=&sort=&direction=` (Pageable), `?search=` (email or display name).
   */
  @Get()
  findAll(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Query({ schema: zSpaceMemberPageable }) query: SpaceMemberPageable,
  ): Promise<Page<User>> {
    return this.spaceMemberService.findAll(spaceId, query);
  }

  /** Adds an existing user by their exact email: 404 when no user has it, 409 when they have a role here. */
  @Post()
  create(@Param('spaceId', UuidParamPipe) spaceId: string, @Body({ schema: zSpaceMemberCreate }) body: SpaceMemberCreate): Promise<User> {
    return this.spaceMemberService.create(spaceId, body);
  }

  @Put(':userId')
  update(
    @Param('spaceId', UuidParamPipe) spaceId: string,
    @Param('userId', UuidParamPipe) userId: string,
    @Body({ schema: zSpaceMemberUpdate }) body: SpaceMemberUpdate,
  ): Promise<User> {
    return this.spaceMemberService.update(spaceId, userId, body);
  }

  /** Takes the space role away; a global role stays. */
  @Delete(':userId')
  @HttpCode(204)
  async remove(@Param('spaceId', UuidParamPipe) spaceId: string, @Param('userId', UuidParamPipe) userId: string): Promise<void> {
    await this.spaceMemberService.remove(spaceId, userId);
  }
}
