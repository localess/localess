import type { Page, SpaceMemberCreate, SpaceMemberPageable, SpaceMemberUpdate, User } from '@localess/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import type { UserSelect } from '../../../shared/entities/user.entity.js';
import { toUser } from '../../../shared/transformers/user.transformer.js';
import { toPage } from '../../../shared/utils/paging.js';
import { SpaceRepository } from '../repositories/space.repository.js';
import { NO_SUCH_USER, SpaceMemberRepository } from '../repositories/space-member.repository.js';

/**
 * The members of a space, as its Space Admins manage them. A member is a user with a role in this space; the list also
 * shows who has access through a global role, which only Admin → Users changes. Every route checks the space first
 * (404 "Space not found" before "Member not found").
 */
@Injectable()
export class SpaceMemberService {
  constructor(
    private readonly spaceRepository: SpaceRepository,
    private readonly spaceMemberRepository: SpaceMemberRepository,
  ) {}

  /** One page of everyone with access, by email unless sorted otherwise. */
  async findAll(spaceId: string, query: SpaceMemberPageable): Promise<Page<User>> {
    await this.requireSpace(spaceId);
    const [rows, total] = await Promise.all([
      this.spaceMemberRepository.findAll(spaceId, query),
      this.spaceMemberRepository.findAllCount(spaceId, query),
    ]);
    return toPage(rows, total, query, toUser);
  }

  /** The user is named by their whole email, never searched: a Space Admin can't list the installation's accounts. */
  async create(spaceId: string, { email, role }: SpaceMemberCreate): Promise<User> {
    await this.requireSpace(spaceId);
    const userId = await this.spaceMemberRepository.findUserIdByEmail(email);
    if (!userId) throw new NotFoundException(NO_SUCH_USER);
    if (!(await this.spaceMemberRepository.create(spaceId, userId, role)))
      throw new ConflictException('This user already has a role in this space');
    return toUser(await this.requireMember(spaceId, userId));
  }

  async update(spaceId: string, userId: string, { role }: SpaceMemberUpdate): Promise<User> {
    await this.requireSpace(spaceId);
    await this.requireMember(spaceId, userId);
    await this.spaceMemberRepository.update(spaceId, userId, role);
    return toUser(await this.requireMember(spaceId, userId));
  }

  async remove(spaceId: string, userId: string): Promise<void> {
    await this.requireSpace(spaceId);
    await this.requireMember(spaceId, userId);
    await this.spaceMemberRepository.delete(spaceId, userId);
  }

  private async requireMember(spaceId: string, userId: string): Promise<UserSelect> {
    const user = await this.spaceMemberRepository.findOne(spaceId, userId);
    if (!user) throw new NotFoundException('Member not found');
    return user;
  }

  private async requireSpace(spaceId: string): Promise<void> {
    if (!(await this.spaceRepository.exists(spaceId))) throw new NotFoundException('Space not found');
  }
}
