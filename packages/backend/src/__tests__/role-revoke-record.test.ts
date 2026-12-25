/**
 * Taking a role away deletes its row, and who had given it goes with the row.
 * The log line is what is left, so it has to name who took it away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { socialRoleMutations } from '../graphql/resolvers/social/roles';
import { logger } from '../utils/logger';

const ADMIN = 'role-revoke-admin';
const GRANTER = 'role-revoke-granter';
const LEADER = 'role-revoke-leader';
const PEOPLE = [ADMIN, GRANTER, LEADER];

const context = (userId: string): ConnectionContext => ({
  connectionId: `role-revoke-${userId}`,
  transport: 'http',
  isAuthenticated: true,
  userId,
});

function revokedLines(info: { mock: { calls: unknown[][] } }): unknown[] {
  return info.mock.calls.filter(([message]) => message === '[CommunityRoles] Role revoked').map(([, fields]) => fields);
}

describe('revokeRole', () => {
  let info: ReturnType<typeof spyOnInfo>;

  function spyOnInfo() {
    return vi.spyOn(logger, 'info').mockImplementation(() => logger);
  }

  beforeEach(async () => {
    await db
      .insert(dbSchema.users)
      .values(PEOPLE.map((id) => ({ id, email: `${id}@test.com`, name: `Name of ${id}` })))
      .onConflictDoNothing();
    await db.delete(dbSchema.communityRoles).where(inArray(dbSchema.communityRoles.userId, PEOPLE));
    await db.insert(dbSchema.communityRoles).values([
      { userId: ADMIN, role: 'admin', boardType: null },
      { userId: LEADER, role: 'community_leader', boardType: null, grantedBy: GRANTER },
      { userId: LEADER, role: 'community_leader', boardType: 'kilter', grantedBy: ADMIN },
    ]);
    info = spyOnInfo();
  });

  afterEach(async () => {
    info.mockRestore();
    await db.delete(dbSchema.communityRoles).where(inArray(dbSchema.communityRoles.userId, PEOPLE));
  });

  it('records who took the role away, who had given it, and nothing but ids', async () => {
    await socialRoleMutations.revokeRole({}, { input: { userId: LEADER, role: 'community_leader' } }, context(ADMIN));

    expect(revokedLines(info)).toEqual([
      {
        roleId: expect.any(Number),
        userId: LEADER,
        role: 'community_leader',
        boardType: null,
        grantedBy: GRANTER,
        revokedBy: ADMIN,
      },
    ]);
    // The same role on one board is another row, and stays.
    const left = await db
      .select({ boardType: dbSchema.communityRoles.boardType })
      .from(dbSchema.communityRoles)
      .where(inArray(dbSchema.communityRoles.userId, [LEADER]));
    expect(left).toEqual([{ boardType: 'kilter' }]);
  });

  it('names the board of a role on one board', async () => {
    await socialRoleMutations.revokeRole(
      {},
      { input: { userId: LEADER, role: 'community_leader', boardType: 'kilter' } },
      context(ADMIN),
    );

    expect(revokedLines(info)).toEqual([
      expect.objectContaining({ userId: LEADER, boardType: 'kilter', grantedBy: ADMIN, revokedBy: ADMIN }),
    ]);
  });

  it('records nothing when there was no such role to take away', async () => {
    await expect(
      socialRoleMutations.revokeRole({}, { input: { userId: GRANTER, role: 'tester' } }, context(ADMIN)),
    ).resolves.toBe(true);
    expect(revokedLines(info)).toEqual([]);
  });

  it('records nothing when the caller is not an admin', async () => {
    await expect(
      socialRoleMutations.revokeRole({}, { input: { userId: LEADER, role: 'community_leader' } }, context(GRANTER)),
    ).rejects.toThrow('Admin role required');
    expect(revokedLines(info)).toEqual([]);
  });
});
