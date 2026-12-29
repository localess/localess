import type { SpaceRole, UserRole } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import type { ChangeEvent } from '../../../infra/events/event.service.js';
import { canReceive, isGlobal, isInSpace } from './event-access.js';

const S = '00000000-0000-7000-8000-000000000001';
const event = (entity: string, spaceId: string | null = S, id?: string): ChangeEvent => ({ spaceId, entity, id, op: 'updated' });
const as = (role: UserRole | null, spaceRoles: Record<string, SpaceRole> = {}) => ({
  id: 'me',
  role,
  spaceRoles: new Map(Object.entries(spaceRoles)),
});

describe('canReceive', () => {
  it('lets admins receive every event, unknown entities included', () => {
    for (const entity of ['contents', 'tokens', 'users', 'webhook_logs', 'something-new']) {
      expect(canReceive(as('admin'), event(entity)), entity).toBe(true);
    }
  });

  it('gives each role the entities its read endpoints allow', () => {
    const cases: [entity: string, allowed: UserRole[], denied: UserRole[]][] = [
      ['contents', ['viewer'], []],
      ['schemas', ['viewer'], []],
      ['assets', ['viewer'], []],
      ['translations', ['viewer'], []],
      ['tokens', ['space_admin'], ['developer']],
      ['webhooks', ['space_admin'], ['developer']],
      ['webhook_logs', ['space_admin'], ['developer']],
      ['space_members', ['space_admin'], ['developer']],
    ];
    for (const [entity, allowed, denied] of cases) {
      for (const role of allowed) expect(canReceive(as(role), event(entity)), `${entity} for ${role}`).toBe(true);
      for (const role of denied) expect(canReceive(as(role), event(entity)), `${entity} for ${role}`).toBe(false);
    }
  });

  it("gives a task's logs' events to the roles that may start its kind", () => {
    const logs = (kind?: string): ChangeEvent => ({ spaceId: S, entity: 'task_logs', id: 't', op: 'created', kind });
    expect(canReceive(as('developer'), logs('schema_import'))).toBe(true);
    expect(canReceive(as('editor'), logs('schema_import'))).toBe(false);
    expect(canReceive(as('editor'), logs('translation_translate'))).toBe(true);
    expect(canReceive(as('editor'), logs('translation_export'))).toBe(false);
    expect(canReceive(as('space_admin'), logs('asset_regen_metadata'))).toBe(true);
    expect(canReceive(as('viewer'), logs('translation_translate'))).toBe(false);
    // Without its kind: admins only.
    expect(canReceive(as('developer'), logs())).toBe(false);
    expect(canReceive(as('admin'), logs())).toBe(true);
  });

  it("gives a task's own events (its row, its progress) to every role, so every screen can tell it runs", () => {
    for (const op of ['updated', 'progress'] as const) {
      const task: ChangeEvent = { spaceId: S, entity: 'tasks', id: 't', op, kind: 'translation_import' };
      for (const role of ['viewer', 'editor'] as const) expect(canReceive(as(role), task), `${op} for ${role}`).toBe(true);
    }
    expect(canReceive(as(null), { spaceId: S, entity: 'tasks', id: 't', op: 'updated' })).toBe(false);
  });

  it('gives user events to admins, and to a user about themselves', () => {
    expect(canReceive(as('developer'), event('users', null, 'other'))).toBe(false);
    expect(canReceive(as('viewer'), event('users', null, 'me'))).toBe(true);
  });

  it('tells every role about integrations, on the global stream', () => {
    for (const role of ['viewer', 'editor', 'developer', 'space_admin'] as const) {
      expect(canReceive(as(role), event('integrations', null, 'unsplash')), role).toBe(true);
    }
    expect(isGlobal(event('integrations', null, 'unsplash'))).toBe(true);
  });

  it('keeps entities without an entry for admins only', () => {
    expect(canReceive(as('developer'), event('something-new'))).toBe(false);
  });

  it('tells a user without any role of their own account only', () => {
    expect(canReceive(as(null), event('users', null, 'me'))).toBe(true);
    expect(canReceive(as(null), event('users', null, 'other'))).toBe(false);
    expect(canReceive(as(null), event('spaces', null, S))).toBe(false);
    expect(canReceive(as(null), event('contents'))).toBe(false);
    expect(canReceive(as(null), event('integrations', null, 'unsplash'))).toBe(false);
  });

  it('checks an event of a space against the role in that space, the higher of the two', () => {
    const OTHER = '00000000-0000-7000-8000-000000000002';
    const member = as(null, { [S]: 'space_admin' });
    expect(canReceive(member, event('contents', S))).toBe(true);
    expect(canReceive(member, event('tokens', S))).toBe(true);
    expect(canReceive(member, event('contents', OTHER))).toBe(false);
    expect(canReceive(member, event('something-new', S))).toBe(false);
    expect(canReceive(as('viewer', { [S]: 'space_admin' }), event('tokens', S))).toBe(true);
    expect(canReceive(as('viewer', { [S]: 'space_admin' }), event('tokens', OTHER))).toBe(false);
    expect(canReceive(as('space_admin', { [S]: 'viewer' }), event('tokens', S))).toBe(true);
  });

  it('tells of a space itself only who may open it', () => {
    const OTHER = '00000000-0000-7000-8000-000000000002';
    expect(canReceive(as('viewer'), event('spaces', null, S))).toBe(true);
    expect(canReceive(as(null, { [S]: 'viewer' }), event('spaces', null, S))).toBe(true);
    expect(canReceive(as(null, { [S]: 'viewer' }), event('spaces', null, OTHER))).toBe(false);
    expect(canReceive(as(null, { [S]: 'viewer' }), event('integrations', null, 'unsplash'))).toBe(true);
    expect(canReceive(as('space_admin'), event('users', null, 'other'))).toBe(false);
  });
});

describe('isGlobal / isInSpace', () => {
  const OTHER = '00000000-0000-7000-8000-000000000002';

  it('puts spaces and users on the global stream, nothing of a space', () => {
    expect(isGlobal(event('spaces', null, S))).toBe(true);
    expect(isGlobal(event('users', null, 'u'))).toBe(true);
    expect(isGlobal(event('contents', S))).toBe(false);
    expect(isGlobal(event('tasks', S))).toBe(false);
  });

  it("puts on a space's stream its own events and the space itself, nothing of another space or of users", () => {
    expect(isInSpace(event('contents', S), S)).toBe(true);
    expect(isInSpace(event('tasks', S), S)).toBe(true);
    expect(isInSpace(event('spaces', null, S), S)).toBe(true);
    expect(isInSpace(event('spaces', null, OTHER), S)).toBe(false);
    expect(isInSpace(event('contents', OTHER), S)).toBe(false);
    expect(isInSpace(event('users', null, 'u'), S)).toBe(false);
  });
});
