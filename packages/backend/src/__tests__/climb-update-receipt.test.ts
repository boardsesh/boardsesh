import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vite-plus/test';
import { boardClimbs, climbMutationReceipts, sprayWalls, userBoards, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { resolvers } from '../graphql/resolvers';

const setter: ConnectionContext = { isAuthenticated: true, userId: 'receipt-setter', connectionId: 'setter' };
const owner: ConnectionContext = { isAuthenticated: true, userId: 'receipt-owner', connectionId: 'owner' };
const identity = {
  clientMutationId: randomUUID(),
  climbUuid: randomUUID().replaceAll('-', '').toUpperCase(),
  boardType: 'spray',
  sprayWallUuid: randomUUID(),
};
const receipt = { uuid: identity.climbUuid, isDraft: false, publishedAt: '2026-10-01T00:00:00.000Z' };
const operationKey = 'update:' + identity.clientMutationId;
const lookup = (overrides: Partial<typeof identity> = {}, ctx = setter) =>
  resolvers.Query.climbUpdateReceipt(null, { ...identity, ...overrides }, ctx);

beforeAll(async () => {
  const layoutId = 11001;
  await db.insert(users).values(
    [setter, owner].map(({ userId }) => ({
      id: userId!,
      email: userId + '@example.test',
      name: userId!,
    })),
  );
  await db.insert(userBoards).values({
    uuid: identity.sprayWallUuid,
    slug: 'receipt-wall',
    ownerId: owner.userId!,
    boardType: 'spray',
    layoutId,
    sizeId: layoutId,
    setIds: '1',
    name: 'Receipt wall',
    isPublic: false,
    isUnlisted: true,
  });
  await db.insert(sprayWalls).values({ boardUuid: identity.sprayWallUuid, layoutId });
  await db.insert(boardClimbs).values({
    boardType: identity.boardType,
    layoutId,
    userId: setter.userId,
    uuid: identity.climbUuid,
    name: 'A later edit',
    isDraft: true,
  });
  await db.insert(climbMutationReceipts).values({
    operationKey,
    climbUuid: identity.climbUuid,
    boardType: identity.boardType,
    userId: setter.userId,
    result: receipt,
  });
});

it('returns the stored outcome and leaves newer edits alone', async () => {
  await expect(lookup()).resolves.toEqual(receipt);
  const [climb] = await db.select().from(boardClimbs).where(eq(boardClimbs.uuid, identity.climbUuid));
  expect(climb).toMatchObject({ name: 'A later edit', isDraft: true });
});

it('requires authentication', async () => {
  await expect(lookup({}, { isAuthenticated: false, connectionId: 'anonymous' })).rejects.toThrow(/Authentication/);
});

it('does not disclose or create a receipt for a different operation, board, climb, account or wall', async () => {
  const missing = randomUUID();
  await expect(lookup({ clientMutationId: missing })).resolves.toBeNull();
  await expect(lookup({ boardType: 'kilter' })).resolves.toBeNull();
  await expect(lookup({ climbUuid: 'another-climb' })).resolves.toBeNull();
  await expect(lookup({}, owner)).resolves.toBeNull();
  await expect(lookup({ sprayWallUuid: randomUUID() })).resolves.toBeNull();
  await expect(lookup({ sprayWallUuid: undefined })).resolves.toBeNull();
  const rows = await db
    .select()
    .from(climbMutationReceipts)
    .where(eq(climbMutationReceipts.operationKey, 'update:' + missing));
  expect(rows).toEqual([]);
});

it('checks current ownership and wall access even with the original capability', async () => {
  const onClimb = eq(boardClimbs.uuid, identity.climbUuid);
  const onWall = eq(userBoards.uuid, identity.sprayWallUuid);
  try {
    await db.update(boardClimbs).set({ userId: owner.userId }).where(onClimb);
    await expect(lookup()).resolves.toBeNull();
    await expect(lookup({}, owner)).resolves.toBeNull();
    await db.update(boardClimbs).set({ userId: setter.userId }).where(onClimb);
    await db.update(userBoards).set({ isUnlisted: false }).where(onWall);
    await expect(lookup()).resolves.toBeNull();
  } finally {
    await db.update(boardClimbs).set({ userId: setter.userId }).where(onClimb);
    await db.update(userBoards).set({ isUnlisted: true }).where(onWall);
  }
});
