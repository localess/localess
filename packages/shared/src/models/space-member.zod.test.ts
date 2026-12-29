import { describe, expect, it } from 'vitest';

import { zSpaceMemberCreate, zSpaceMemberUpdate } from './space.zod.js';
import { zUserAdd, zUserUpdate } from './user.zod.js';

const A = '01890000-0000-7000-8000-00000000000a';
const B = '01890000-0000-7000-8000-00000000000b';

describe('space members', () => {
  it('a member has any role but admin', () => {
    expect(zSpaceMemberUpdate.safeParse({ role: 'space_admin' }).success).toBe(true);
    expect(zSpaceMemberUpdate.safeParse({ role: 'admin' }).success).toBe(false);
    expect(zSpaceMemberUpdate.safeParse({ role: null }).success).toBe(false);
    expect(zSpaceMemberCreate.parse({ email: ' a@example.com ', role: 'viewer' })).toEqual({ email: 'a@example.com', role: 'viewer' });
  });

  it("a user's list names each space once", () => {
    const viewer = (spaceId: string) => ({ spaceId, role: 'viewer' });
    expect(zUserUpdate.safeParse({ role: null, spaceMembers: [viewer(A), viewer(B)] }).success).toBe(true);
    expect(zUserUpdate.safeParse({ role: null, spaceMembers: [viewer(A), viewer(A)] }).success).toBe(false);
    expect(zUserUpdate.safeParse({ role: null, spaceMembers: [viewer(A), viewer(A.toUpperCase())] }).success).toBe(false);
    expect(zUserUpdate.safeParse({ role: null, spaceMembers: [viewer('nope')] }).success).toBe(false);
    expect(zUserUpdate.safeParse({ role: null }).success).toBe(true);
    expect(zUserAdd.safeParse({ email: 'a@example.com', spaceMembers: [{ spaceId: A, role: 'admin' }] }).success).toBe(false);
  });
});
