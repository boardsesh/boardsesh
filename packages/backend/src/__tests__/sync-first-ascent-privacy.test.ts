import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { syncQueries } from '../graphql/resolvers/sync/queries';

const setter = randomUUID();
const quiet = randomUUID();
const privateSender = randomUUID();
const noted = randomUUID();
const follower = randomUUID();
const blocked = randomUUID();
const users = [setter, quiet, privateSender, noted, follower, blocked];
const climbUuid = randomUUID();
const imported = randomUUID();
const hiddenTick = randomUUID();
const republished = randomUUID();
const scope = { boardType: 'kilter', layoutId: 96_752 };
const when = (day: number) => `2026-02-0${day}T10:00:00Z`;
const ctx = (userId: string) => ({ userId, isAuthenticated: true, connectionId: randomUUID() }) as ConnectionContext;

beforeAll(async () => {
  await db.insert(schema.users).values(users.map((id) => ({ id, name: id, email: `${id}@test.invalid` })));
  await db.insert(schema.userProfiles).values([
    { userId: privateSender, isPrivate: true, privacyRevision: 2 },
    { userId: noted, isPrivate: false, displayName: 'Visible sender' },
  ]);
  await db.insert(schema.userFollows).values([
    { followerId: follower, followingId: quiet },
    { followerId: blocked, followingId: noted },
  ]);
  await db.insert(schema.userBlocks).values([quiet, noted].map((blockerId) => ({ blockerId, blockedId: blocked })));
  await db.insert(schema.boardClimbs).values([
    { ...scope, uuid: climbUuid, name: 'App climb', userId: setter, isListed: true },
    { ...scope, uuid: imported, name: 'Manufacturer climb', isListed: true },
  ]);
  const stats = {
    boardType: scope.boardType,
    angle: 40,
    ascensionistCount: 3,
    faAt: when(1),
    updatedAt: new Date(when(5)),
  };
  await db.insert(schema.boardClimbStats).values([
    { ...stats, climbUuid, faUsername: 'Stored private name' },
    { ...stats, climbUuid: imported, faUsername: 'Manufacturer credit' },
  ]);

  const send = { boardType: scope.boardType, climbUuid, angle: 40, status: 'send' as const };
  await db.insert(schema.boardseshTicks).values([
    { ...send, uuid: hiddenTick, userId: quiet, climbedAt: when(1), comment: 'Only me' },
    { ...send, uuid: republished, userId: privateSender, climbedAt: when(2), comment: 'Public consent' },
    { ...send, uuid: randomUUID(), userId: quiet, climbedAt: when(3), comment: '  \t\n' },
    { ...send, uuid: randomUUID(), userId: noted, climbedAt: when(4), comment: 'High heel' },
  ]);
  await db.insert(schema.contentPrivacy).values([
    { entityType: 'tick', entityId: hiddenTick, ownerId: quiet, audience: 'only_me' },
    { entityType: 'tick', entityId: republished, ownerId: privateSender, audience: 'public', publicConsentRevision: 1 },
  ]);
});

afterAll(async () => {
  await db.delete(schema.contentPrivacy).where(inArray(schema.contentPrivacy.entityId, [hiddenTick, republished]));
  await db.delete(schema.boardClimbStats).where(inArray(schema.boardClimbStats.climbUuid, [climbUuid, imported]));
  await db.delete(schema.boardClimbs).where(inArray(schema.boardClimbs.uuid, [climbUuid, imported]));
  await db.delete(schema.users).where(inArray(schema.users.id, users));
});

async function pull(viewerId: string, supplement = false) {
  const result = await syncQueries.syncClimbStats(
    undefined,
    {
      ...scope,
      limit: 20,
      ...(supplement
        ? { audience: 'SNAPSHOT_SUPPLEMENTAL' as const, snapshotClimbWatermark: { updatedAt: when(5), syncSeq: '1' } }
        : {}),
    },
    ctx(viewerId),
  );
  return result.documents as Record<string, unknown>[];
}

describe('first-ascent credits in downloaded stats', () => {
  it.each([
    ['the sender', quiet, quiet, 1],
    ['an approved follower', follower, quiet, 3],
    ['a non-follower reading a public send without a note', setter, quiet, 3],
  ] as const)('pairs the first eligible name and date for %s', async (_, viewer, name, day) => {
    const rows = await pull(viewer);
    expect(rows.find((row) => row.climb_uuid === climbUuid)).toMatchObject({
      fa_username: name,
      fa_at: expect.stringContaining(when(day).slice(0, 19)),
    });
    expect(rows.find((row) => row.climb_uuid === imported)).toMatchObject({
      fa_username: 'Manufacturer credit',
      fa_at: expect.stringContaining(when(1).slice(0, 19)),
    });
  });

  it('returns neither field when both eligible senders have blocked the viewer', async () => {
    const rows = await pull(blocked);
    expect(rows.find((row) => row.climb_uuid === climbUuid)).toMatchObject({ fa_username: null, fa_at: null });
  });

  it('picks the same unannotated send for snapshot supplements and the exact saved-climb mirror', async () => {
    const credit = {
      climb_uuid: climbUuid,
      fa_username: quiet,
      fa_at: expect.stringContaining(when(3).slice(0, 19)),
    };
    expect(await pull(setter, true)).toContainEqual(expect.objectContaining(credit));
    const mirrored = await syncQueries.syncClimbDocuments(undefined, { ...scope, climbUuid }, ctx(setter));
    expect(mirrored?.stats).toMatchObject([credit]);
  });
});
