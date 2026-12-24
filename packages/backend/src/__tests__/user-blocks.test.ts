/**
 * Blocking (#9075, docs/product/blocking.md): the mutations and the climber's
 * own list. What a block hides is tested surface by surface in the other
 * `user-blocks-*` files. Real Postgres.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { count, sql } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { requestPrivacyFollow } from '../graphql/resolvers/privacy/follows';
import { BLOCK_LIMIT, blockUser } from '../services/user-blocks';
import {
  ANNA,
  BEN,
  CARA,
  ask,
  clearBlocks,
  follow,
  nameOf,
  runField,
  seedClimbers,
  type Viewer,
} from './helpers/block-world';

const PAIR = [ANNA, BEN];
const BOTH_WAYS = [PAIR, [BEN, ANNA]];
const setterOf = (userId: string) => `setter ${userId}`;
const loginOf = (userId: string) => `login ${userId}`;
const boardUuids = new Map(PAIR.map((userId) => [userId, randomUUID()]));
const boardOf = (userId: string) => boardUuids.get(userId)!;

const act = (field: 'blockUser' | 'unblockUser', viewerId: Viewer, userId: string) =>
  runField('mutation', field, viewerId, { args: `userId: "${userId}"` });
const refusal = async (field: 'blockUser' | 'unblockUser', viewerId: Viewer, userId: string) =>
  (await act(field, viewerId, userId)).errors.map(({ message, extensions }) => ({ message, code: extensions.code }));
const blocks = () =>
  db.select({ blockerId: schema.userBlocks.blockerId, blockedId: schema.userBlocks.blockedId }).from(schema.userBlocks);

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  await db.insert(schema.boardClimbs).values(
    PAIR.map((userId) => ({
      uuid: `set-by-${userId}`,
      boardType: 'kilter',
      layoutId: 90_754,
      userId,
      setterUsername: setterOf(userId),
      name: 'Line',
      frames: 'p1r12',
      framesCount: 1,
      isDraft: false,
      isListed: true,
    })),
  );
  await db
    .insert(schema.userBoardMappings)
    .values(PAIR.map((userId) => ({ userId, boardType: 'kilter', boardUsername: loginOf(userId) })));
  await db.insert(schema.userBoards).values(
    PAIR.map((ownerId) => ({
      uuid: boardOf(ownerId),
      slug: `blocks-own-${boardOf(ownerId)}`,
      ownerId,
      name: 'Garage',
      boardType: 'kilter',
      layoutId: 90_754,
      sizeId: 10,
      setIds: '1',
    })),
  );
});
beforeEach(async () => {
  await clearBlocks();
  await db.delete(schema.userFollows);
  await db.delete(schema.userFollowRequests);
  await db.delete(schema.setterFollows);
  await db.delete(schema.resourceGrants);
  await db.delete(schema.notifications);
});
afterAll(() => vi.unstubAllEnvs());

describe('blockUser', () => {
  it('blocks once, however often it is asked', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await act('blockUser', ANNA, BEN)).toEqual({ answer: true, errors: [] });
    }
    expect(await blocks()).toEqual([{ blockerId: ANNA, blockedId: BEN }]);
  });

  it('needs a signed-in climber', async () => {
    for (const field of ['blockUser', 'unblockUser'] as const) {
      expect(await refusal(field, null, BEN)).toHaveLength(1);
    }
    expect((await runField('query', 'blockedUsers', null)).errors).toHaveLength(1);
    expect(await blocks()).toEqual([]);
  });

  it('refuses yourself, and an account that does not exist', async () => {
    expect(await refusal('blockUser', ANNA, ANNA)).toEqual([
      { message: 'Cannot block yourself', code: 'BAD_USER_INPUT' },
    ]);
    expect(await refusal('blockUser', ANNA, 'blk-nobody')).toEqual([{ message: 'Not found', code: 'NOT_FOUND' }]);
    expect(await blocks()).toEqual([]);
  });

  it('answers somebody who is blocked as if the other account did not exist', async () => {
    await act('blockUser', ANNA, BEN);
    expect(await refusal('blockUser', BEN, ANNA)).toEqual(await refusal('blockUser', BEN, 'blk-nobody'));
    expect(await blocks()).toEqual([{ blockerId: ANNA, blockedId: BEN }]);
  });

  it('takes one side when both block each other at the same moment', async () => {
    const answers = await Promise.all(BOTH_WAYS.map(([blockerId, blockedId]) => blockUser(blockerId, blockedId)));
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await blocks()).toHaveLength(1);
  });

  it('is rate limited, together with unblockUser', async () => {
    for (let attempt = 0; attempt < 15; attempt += 1) {
      expect((await act('blockUser', ANNA, BEN)).errors).toEqual([]);
      expect((await act('unblockUser', ANNA, BEN)).errors).toEqual([]);
    }
    expect((await act('blockUser', ANNA, BEN)).errors).toHaveLength(1);
    expect(await blocks()).toEqual([]);
  });

  it('works while the privacy controls are switched off', async () => {
    vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '0');
    try {
      expect(await act('blockUser', ANNA, BEN)).toEqual({ answer: true, errors: [] });
      expect(await ask('publicProfile', BEN, { args: `userId: "${ANNA}"` })).toBeNull();
    } finally {
      vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
    }
  });
});

describe('how many people one climber can block', () => {
  const strangers = (total: number) =>
    db.execute(sql`INSERT INTO users (id, email, name)
      SELECT 'blk-stranger-' || n, 'blk-stranger-' || n || '@test.com', 'Stranger ' || n
      FROM generate_series(1, ${total}::int) n ON CONFLICT (id) DO NOTHING`);

  it('stops at the limit, where every block can still be found and lifted', async () => {
    await strangers(BLOCK_LIMIT);
    await db.execute(sql`INSERT INTO user_blocks (blocker_id, blocked_id)
      SELECT ${ANNA}, 'blk-stranger-' || n FROM generate_series(1, ${BLOCK_LIMIT - 1}::int) n`);
    expect(await act('blockUser', ANNA, BEN)).toEqual({ answer: true, errors: [] });
    expect(await refusal('blockUser', ANNA, CARA)).toEqual([
      { message: 'You can block up to 1,000 climbers. Unblock one first.', code: 'BLOCK_LIMIT_REACHED' },
    ]);
    expect(await ask('blockedUsers', ANNA)).toHaveLength(BLOCK_LIMIT);

    // Someone already blocked is no new block, and an account that is not there still reads as missing.
    expect(await act('blockUser', ANNA, BEN)).toEqual({ answer: true, errors: [] });
    expect(await refusal('blockUser', ANNA, 'blk-nobody')).toEqual([{ message: 'Not found', code: 'NOT_FOUND' }]);
    // Being blocked by many takes nothing from your own allowance.
    expect(await act('blockUser', CARA, ANNA)).toEqual({ answer: true, errors: [] });

    await act('unblockUser', ANNA, BEN);
    expect(await act('blockUser', ANNA, 'blk-stranger-1000')).toEqual({ answer: true, errors: [] });
  });
});

/** Everything the two can hold of each other, and the same from a third climber. */
async function seedTies(): Promise<void> {
  for (const [holderId, otherId] of [...BOTH_WAYS, [CARA, ANNA], [ANNA, CARA]]) {
    await follow(holderId, otherId);
  }
  await db
    .insert(schema.userFollowRequests)
    .values([
      ...BOTH_WAYS.map(([requesterId, recipientId]) => ({ requesterId, recipientId })),
      { requesterId: CARA, recipientId: ANNA },
    ]);
  await db
    .insert(schema.setterFollows)
    .values([
      ...BOTH_WAYS.flatMap(([followerId, setterId]) =>
        [setterOf(setterId), loginOf(setterId)].map((setterUsername) => ({ followerId, setterUsername })),
      ),
      { followerId: BEN, setterUsername: 'somebody else' },
      { followerId: CARA, setterUsername: setterOf(ANNA) },
    ]);
  const grant = (ownerId: string, userId: string, status: 'pending' | 'approved' | 'revoked') => ({
    kind: 'board' as const,
    resourceId: boardOf(ownerId),
    userId,
    status,
  });
  await db
    .insert(schema.resourceGrants)
    .values([grant(ANNA, BEN, 'approved'), grant(BEN, ANNA, 'pending'), grant(ANNA, CARA, 'approved')]);
  await db.insert(schema.notifications).values(
    BOTH_WAYS.flatMap(([actorId, recipientId]) => [
      { uuid: randomUUID(), actorId, recipientId, type: 'follow_request' as const, entityId: actorId },
      {
        uuid: randomUUID(),
        actorId,
        recipientId,
        type: 'board_access_requested' as const,
        entityType: 'board' as const,
        entityId: boardOf(recipientId),
      },
    ]),
  );
}

const ties = async () => ({
  follows: await db
    .select({ from: schema.userFollows.followerId, to: schema.userFollows.followingId })
    .from(schema.userFollows)
    .orderBy(schema.userFollows.followerId),
  requests: await db
    .select({ from: schema.userFollowRequests.requesterId, to: schema.userFollowRequests.recipientId })
    .from(schema.userFollowRequests),
  setters: await db
    .select({ from: schema.setterFollows.followerId, to: schema.setterFollows.setterUsername })
    .from(schema.setterFollows)
    .orderBy(schema.setterFollows.followerId),
  grants: await db
    .select({ userId: schema.resourceGrants.userId, status: schema.resourceGrants.status })
    .from(schema.resourceGrants),
  notifications: (await db.select({ total: count() }).from(schema.notifications))[0].total,
});

const ONLY_WITH_OTHERS = {
  follows: [
    { from: ANNA, to: CARA },
    { from: CARA, to: ANNA },
  ],
  requests: [{ from: CARA, to: ANNA }],
  setters: [
    { from: BEN, to: 'somebody else' },
    { from: CARA, to: setterOf(ANNA) },
  ],
  grants: [{ userId: CARA, status: 'approved' }],
  notifications: 0,
};

describe('what a block takes back', () => {
  it('is every follow, request and board place, both ways, and nothing of anyone else’s', async () => {
    await seedTies();
    await act('blockUser', ANNA, BEN);
    expect(await ties()).toEqual(ONLY_WITH_OTHERS);
  });

  it('does not come back when the block is lifted', async () => {
    await seedTies();
    await act('blockUser', ANNA, BEN);
    expect(await act('unblockUser', ANNA, BEN)).toEqual({ answer: true, errors: [] });
    expect(await blocks()).toEqual([]);
    expect(await ties()).toEqual(ONLY_WITH_OTHERS);
    // They start over as strangers, and either may follow again.
    expect(await ask('publicProfile', BEN, { args: `userId: "${ANNA}"` })).toMatchObject({
      displayName: nameOf(ANNA),
      isFollowedByMe: false,
    });
    expect((await runField('mutation', 'followUser', BEN, { args: `input: { userId: "${ANNA}" }` })).errors).toEqual(
      [],
    );
  });

  it('leaves out a board the owner had already closed to them', async () => {
    await db
      .insert(schema.resourceGrants)
      .values({ kind: 'board', resourceId: boardOf(ANNA), userId: BEN, status: 'revoked' });
    await act('blockUser', ANNA, BEN);
    await act('unblockUser', ANNA, BEN);
    expect((await ties()).grants).toEqual([{ userId: BEN, status: 'revoked' }]);
  });

  it('beats a follow asked for at the same moment', async () => {
    for (let round = 0; round < 5; round += 1) {
      await clearBlocks();
      await Promise.allSettled([requestPrivacyFollow(BEN, ANNA), blockUser(ANNA, BEN)]);
      expect(await blocks()).toHaveLength(1);
      expect((await ties()).follows).toEqual([]);
    }
  });
});

describe('unblockUser', () => {
  it('answers the same whether or not there was a block, and never lifts the other’s', async () => {
    expect(await act('unblockUser', BEN, ANNA)).toEqual({ answer: true, errors: [] });
    expect(await act('unblockUser', BEN, 'blk-nobody')).toEqual({ answer: true, errors: [] });
    await act('blockUser', ANNA, BEN);
    expect(await act('unblockUser', BEN, ANNA)).toEqual({ answer: true, errors: [] });
    expect(await blocks()).toEqual([{ blockerId: ANNA, blockedId: BEN }]);
  });
});

describe('blockedUsers', () => {
  it('lists who you block, latest first, and never who blocks you', async () => {
    await db.insert(schema.userBlocks).values([
      { blockerId: ANNA, blockedId: BEN, createdAt: new Date('2026-12-01T10:00:00Z') },
      { blockerId: ANNA, blockedId: CARA, createdAt: new Date('2026-12-02T10:00:00Z') },
    ]);
    expect(await ask('blockedUsers', ANNA)).toEqual([
      {
        id: CARA,
        displayName: nameOf(CARA),
        avatarUrl: `https://img.example.test/${CARA}.png`,
        blockedAt: '2026-12-02T10:00:00.000Z',
      },
      expect.objectContaining({ id: BEN, blockedAt: '2026-12-01T10:00:00.000Z' }),
    ]);
    expect(await ask('blockedUsers', BEN)).toEqual([]);
  });
});
