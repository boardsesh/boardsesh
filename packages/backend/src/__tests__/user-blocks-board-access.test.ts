/**
 * Blocking (#9075, docs/product/blocking.md): a board place that is being given
 * while one of the two blocks the other. Whichever comes second has to see the
 * first, or the blocked climber keeps the board and the owner cannot see them on
 * it. Real Postgres: see helpers/block-world.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { blockUser } from '../services/user-blocks';
import { canAccessResource } from '../services/privacy';
import { ANNA, BEN, block, clearBlocks, runField, seedClimbers } from './helpers/block-world';
import { createBarrier, handleLater } from './helpers/concurrency';

const BOARD = randomUUID();
const onBoard = `kind: board, resourceId: "${BOARD}"`;
let token = '';

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  await db.insert(schema.userBoards).values({
    uuid: BOARD,
    slug: `blocks-raced-${BOARD}`,
    ownerId: ANNA,
    name: 'Garage',
    boardType: 'kilter',
    layoutId: 90_756,
    sizeId: 10,
    setIds: '1',
    isPublic: false,
  });
  await db
    .insert(schema.resourcePrivacy)
    .values({ kind: 'board', resourceId: BOARD, ownerId: ANNA, audience: 'invite_only' });
  const { answer } = await runField('query', 'boardShareLink', ANNA, { args: `boardUuid: "${BOARD}"` });
  token = (answer as { token: string }).token;
});
beforeEach(async () => {
  await clearBlocks();
  await db.delete(schema.resourceGrants);
});
afterAll(() => vi.unstubAllEnvs());

const redeem = () => runField('mutation', 'redeemBoardShareLink', BEN, { args: `token: "${token}"` });
const invite = () => runField('mutation', 'inviteResourceMember', ANNA, { args: `${onBoard}, userId: "${BEN}"` });
const benOpensTheBoard = () => canAccessResource('board', BOARD, BEN);
const grants = () => db.select({ status: schema.resourceGrants.status }).from(schema.resourceGrants);

/** Until `count` statements of this database wait for a lock. */
async function lockWaiters(count: number): Promise<void> {
  await vi.waitFor(async () => {
    const [activity] = await db.execute<{ waiting: number }>(
      sql`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    expect(activity.waiting).toBeGreaterThanOrEqual(count);
  });
}

/**
 * Hold an uncommitted place for Ben, so `givePlace` waits at its own insert,
 * after it asked about blocks. Block meanwhile, then roll the held row back. The
 * block either finishes first or waits its turn behind `givePlace`.
 */
async function blockDuring(givePlace: () => Promise<unknown>, blockerId: string, blockedId: string): Promise<void> {
  const held = createBarrier();
  const release = createBarrier();
  const holder = db.transaction(async (transaction) => {
    await transaction
      .insert(schema.resourceGrants)
      .values({ kind: 'board', resourceId: BOARD, userId: BEN, status: 'pending' });
    held.release();
    await release.promise;
    transaction.rollback();
  });
  handleLater(holder);
  try {
    await held.promise;
    const giving = givePlace();
    handleLater(giving);
    await lockWaiters(1);
    const blocking = blockUser(blockerId, blockedId);
    handleLater(blocking);
    await Promise.race([blocking, lockWaiters(2)]);
    release.release();
    await giving;
    expect(await blocking).toBe(true);
  } finally {
    release.release();
    await Promise.allSettled([holder]);
  }
}

describe('a place on a board given while somebody blocks', () => {
  it.each([
    ['the owner', ANNA, BEN],
    ['the invited climber', BEN, ANNA],
  ])('by name is gone when %s blocks', async (_label, blockerId, blockedId) => {
    await blockDuring(invite, blockerId, blockedId);
    expect(await grants()).toEqual([]);
    expect(await benOpensTheBoard()).toBe(false);
  });

  it.each([
    ['the owner', ANNA, BEN],
    ['the climber with the link', BEN, ANNA],
  ])('by share link is gone when %s blocks', async (_label, blockerId, blockedId) => {
    await blockDuring(redeem, blockerId, blockedId);
    expect(await grants()).toEqual([]);
    expect(await benOpensTheBoard()).toBe(false);
  });

  it('is refused when the block came first', async () => {
    await block();
    for (const givePlace of [redeem, invite]) {
      expect((await givePlace()).errors.map(({ extensions }) => extensions.code)).toEqual(['NOT_FOUND']);
    }
    expect(await grants()).toEqual([]);
  });
});

describe('blocking somebody again', () => {
  it('takes back what is left between the two', async () => {
    await block();
    await db
      .insert(schema.resourceGrants)
      .values({ kind: 'board', resourceId: BOARD, userId: BEN, status: 'approved', invitedBy: ANNA });
    await db.insert(schema.userFollows).values({ followerId: BEN, followingId: ANNA });
    expect(await benOpensTheBoard()).toBe(true);

    expect(await blockUser(ANNA, BEN)).toBe(true);
    expect(await benOpensTheBoard()).toBe(false);
    expect(
      await db
        .select()
        .from(schema.userFollows)
        .where(and(eq(schema.userFollows.followerId, BEN), eq(schema.userFollows.followingId, ANNA))),
    ).toEqual([]);
  });
});
