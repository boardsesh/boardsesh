/**
 * Blocking (#9075, docs/product/blocking.md): what somebody publishes. Logs,
 * beta, playlists, proposals and the feeds. Real Postgres, and every answer read
 * whole: see helpers/block-world.ts. Comments, votes and notifications are in
 * user-blocks-conversations.test.ts, sessions in user-blocks-places.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  ANNA,
  BEN,
  CARA,
  ask,
  block,
  clearBlocks,
  expectHiddenBetween,
  follow,
  nameOf,
  other,
  runField,
  seedClimbers,
} from './helpers/block-world';
import { insertBenchmarkClimb, insertBenchmarkTick } from './helpers/profile-benchmarks-fixture';

const LAYOUT_ID = 90_751;
/** Set by nobody on Boardsesh, so the only names on it come from what people add. */
const CLIMB = 'blocks-shared-climb';
const WALL = randomUUID();
let wallId: number;
const yesterday = new Date(Date.now() - 86_400_000);
const playlistOf = (userId: string) => `${userId}-playlist`;

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  // Mutual follows: the feeds of people you follow must hide a blocked person
  // even while a follow row is still there.
  for (const followerId of [ANNA, BEN, CARA]) {
    for (const followingId of [ANNA, BEN, CARA]) {
      if (followerId !== followingId) {
        await follow(followerId, followingId);
      }
    }
  }
  // Followed as a setter name too: that way into a feed asks nothing about the account.
  await db
    .insert(schema.setterFollows)
    .values(
      [ANNA, BEN].flatMap((setter) =>
        [other(setter), CARA].map((followerId) => ({ followerId, setterUsername: `setter ${setter.toUpperCase()}` })),
      ),
    );
  await db.insert(schema.boardClimbs).values(
    [
      { uuid: CLIMB, name: 'Shared line', createdAt: '2026-01-01T10:00:00.000Z' },
      ...[ANNA, BEN].map((userId) => ({
        uuid: `new-climb-${userId === ANNA ? 'one' : 'two'}`,
        name: 'Fresh line',
        userId,
        setterUsername: `setter ${userId.toUpperCase()}`,
        createdAt: yesterday.toISOString(),
        publishedAt: yesterday.toISOString(),
      })),
    ].map((climb) => ({
      boardType: 'kilter',
      layoutId: LAYOUT_ID,
      frames: 'p1r12',
      framesCount: 1,
      isDraft: false,
      isListed: true,
      compatibleSizeIds: [10],
      requiredSetIds: [1],
      ...climb,
    })),
  );
  const [wall] = await db
    .insert(schema.userBoards)
    .values({
      uuid: WALL,
      slug: `blocks-wall-${WALL}`,
      ownerId: CARA,
      name: 'Shared wall',
      boardType: 'kilter',
      layoutId: LAYOUT_ID,
      sizeId: 10,
      setIds: '1',
      isPublic: true,
    })
    .returning({ id: schema.userBoards.id });
  wallId = Number(wall.id);
  for (const userId of [ANNA, BEN]) {
    await db.insert(schema.boardseshTicks).values({
      uuid: `${userId}-tick`,
      userId,
      climbUuid: CLIMB,
      boardType: 'kilter',
      angle: 40,
      status: 'send',
      difficulty: 20,
      quality: 4,
      comment: `${userId} note`,
      climbedAt: yesterday.toISOString(),
      boardId: wallId,
    });
    await db.insert(schema.boardBetaLinks).values({
      boardType: 'kilter',
      climbUuid: CLIMB,
      link: `https://beta.example.test/${userId}`,
      createdByUserId: userId,
      foreignUsername: `${userId}-handle`,
      thumbnail: `/static/beta-link-thumbnails/${userId}.png`,
      isListed: true,
      createdAt: yesterday.toISOString(),
    });
    const [playlist] = await db
      .insert(schema.playlists)
      .values({
        uuid: playlistOf(userId),
        boardType: 'kilter',
        layoutId: LAYOUT_ID,
        name: `${userId} list`,
        isPublic: true,
      })
      .returning({ id: schema.playlists.id });
    await db.insert(schema.playlistOwnership).values({ playlistId: playlist.id, userId });
    await db.insert(schema.playlistClimbs).values({ playlistId: playlist.id, climbUuid: CLIMB, angle: 40 });
    await db.insert(schema.climbProposals).values({
      uuid: `proposal-${userId === ANNA ? 'one' : 'two'}`,
      climbUuid: CLIMB,
      boardType: 'kilter',
      angle: userId === ANNA ? 40 : 45,
      proposerId: userId,
      type: 'grade',
      proposedValue: '21',
      currentValue: '20',
      reason: 'Harder than it looks',
    });
  }
  // Profile summaries and the shared-sends ranking both use this benchmark.
  await insertBenchmarkClimb('blocks-benchmark', { 40: 18 }, { setterUsername: 'somebody-else' });
  for (const userId of [ANNA, BEN]) {
    await insertBenchmarkTick(`${userId}-benchmark-tick`, userId, 'blocks-benchmark');
    await db
      .insert(schema.userClimbPercentiles)
      .values({ userId, totalDistinctClimbs: 2, percentile: 50, totalActiveUsers: 3 });
  }
  // What the fan-out wrote for each follower before anybody blocked anybody.
  await db.insert(schema.feedItems).values(
    [ANNA, BEN, CARA].flatMap((recipientId) =>
      [ANNA, BEN]
        .filter((actorId) => actorId !== recipientId)
        .map((actorId) => ({
          recipientId,
          actorId,
          type: 'ascent' as const,
          entityType: 'tick' as const,
          entityId: `${actorId}-tick`,
          metadata: { climbUuid: CLIMB, climbName: 'Shared line', boardType: 'kilter' },
        })),
    ),
  );
});
beforeEach(clearBlocks);
afterAll(() => vi.unstubAllEnvs());

describe('the logbook', () => {
  it('of a blocked person opens to nobody across the block', async () => {
    await expectHiddenBetween((viewerId, userId) =>
      ask('userTicks', viewerId, {
        omit: ['createdAt', 'updatedAt'],
        args: `userId: "${userId}", boardType: "kilter"`,
      }),
    );
    for (const field of ['userAscentsFeed', 'userGroupedAscentsFeed']) {
      await expectHiddenBetween((viewerId, userId) =>
        ask(field, viewerId, { args: `userId: "${userId}", input: { limit: 10 }` }),
      );
    }
  });

  it.each([
    ['userProfileStats', ''],
    ['userTickCountsByBoard', ''],
    ['userLoggedSetters', ', boardType: "kilter"'],
    ['profileSummary', ', input: { period: allTime }'],
    ['profileBenchmarks', ', input: { boardType: "kilter" }'],
  ])('answers %s as it does for an empty logbook', async (field, moreArgs) => {
    const read = (viewerId: string | null, userId: string) =>
      ask(field, viewerId, { args: `userId: "${userId}"${moreArgs}` });
    const open = await read(CARA, ANNA);
    const empty = await read(ANNA, CARA);
    expect(open).not.toEqual(empty);
    expect(await read(BEN, ANNA)).toEqual(open);
    await block();
    expect(await read(BEN, ANNA)).toEqual(empty);
    expect(await read(ANNA, BEN)).toEqual(empty);
    expect(await read(CARA, ANNA)).toEqual(open);
    const guest = await read(null, ANNA);
    if (field === 'profileSummary') {
      const summary = open as { recap: Record<string, unknown> | null };
      expect(guest).toEqual({ ...summary, recap: summary.recap ? { ...summary.recap, sessions: [] } : null });
    } else {
      expect(guest).toEqual(open);
    }
  });

  it('answers the percentile as it does for a private account', async () => {
    const read = (viewerId: string | null, userId: string) =>
      ask('userClimbPercentile', viewerId, { args: `userId: "${userId}"` });
    const open = { totalDistinctClimbs: 2, percentile: 50, totalActiveUsers: 3 };
    const closed = { totalDistinctClimbs: 0, percentile: 0, totalActiveUsers: 0 };
    expect(await read(BEN, ANNA)).toEqual(open);
    await block();
    expect(await read(BEN, ANNA)).toEqual(closed);
    expect(await read(ANNA, BEN)).toEqual(closed);
    expect(await read(CARA, ANNA)).toEqual(open);
    expect(await read(null, ANNA)).toEqual(open);
  });
});

describe('the page of a climb both logged', () => {
  it('leaves each out of the other’s logs', async () => {
    await expectHiddenBetween(
      (viewerId) => ask('climbLogs', viewerId, { args: `input: { boardType: "kilter", climbUuid: "${CLIMB}" }` }),
      { signedOut: false },
    );
    await expectHiddenBetween(
      (viewerId) =>
        ask('followingClimbAscents', viewerId, { args: `input: { boardType: "kilter", climbUuid: "${CLIMB}" }` }),
      { signedOut: false },
    );
  });

  it('ranks neither among climbers like the other', async () => {
    const likeMe = (viewerId: string) =>
      ask('climbLogs', viewerId, { args: `input: { boardType: "kilter", climbUuid: "${CLIMB}", likeMe: true }` });
    const extra = Array.from({ length: 48 }, () => randomUUID());
    const rows = [ANNA, BEN].flatMap((userId) =>
      extra.map((climbUuid) => ({
        uuid: randomUUID(),
        userId,
        boardType: 'kilter',
        climbUuid,
        angle: 40,
        status: 'send' as const,
        climbedAt: yesterday.toISOString(),
      })),
    );
    await db
      .insert(schema.boardClimbs)
      .values(extra.map((uuid) => ({ uuid, boardType: 'kilter', layoutId: LAYOUT_ID, name: uuid, isListed: true })));
    try {
      await db.insert(schema.boardseshTicks).values(rows);
      expect(await likeMe(ANNA)).toMatchObject({ items: [{ userId: BEN, sharedSends: 50 }] });
      expect(await likeMe(BEN)).toMatchObject({ items: [{ userId: ANNA, sharedSends: 50 }] });
      await block();
      expect(await likeMe(ANNA)).toMatchObject({ items: [] });
      expect(await likeMe(BEN)).toMatchObject({ items: [] });
    } finally {
      await db.delete(schema.boardseshTicks).where(inArray(schema.boardseshTicks.climbUuid, extra));
      await db.delete(schema.boardClimbs).where(inArray(schema.boardClimbs.uuid, extra));
    }
  });

  it('leaves each out of the other’s beta', async () => {
    await expectHiddenBetween((viewerId) =>
      ask('betaLinks', viewerId, { args: `boardType: "kilter", climbUuid: "${CLIMB}"` }),
    );
    await expectHiddenBetween((viewerId) => ask('recentBetaLinks', viewerId, { args: 'limit: 20' }));
    await expectHiddenBetween((viewerId, userId) => ask('userBetaLinks', viewerId, { args: `userId: "${userId}"` }));
  });

  it('keeps a grade proposal in the count, without naming who made it', async () => {
    const proposals = (viewerId: string | null) =>
      ask('climbProposals', viewerId, { args: `input: { climbUuid: "${CLIMB}", boardType: "kilter" }` });
    await expectHiddenBetween(proposals);
    expect(await proposals(ANNA)).toMatchObject({ totalCount: 2 });
    await expectHiddenBetween((viewerId) =>
      ask('browseProposals', viewerId, { args: 'input: { boardType: "kilter" }' }),
    );
  });
});

describe('a wall both climb on', () => {
  it('leaves each out of the other’s leaderboard and recent sends', async () => {
    await expectHiddenBetween((viewerId) =>
      ask('boardLeaderboard', viewerId, { args: `input: { boardUuid: "${WALL}" }` }),
    );
    await expectHiddenBetween((viewerId) =>
      ask('boardClimbRecentSenders', viewerId, {
        args: `boardId: ${wallId}, boardUuid: "${WALL}", climbUuid: "${CLIMB}", angle: 40`,
      }),
    );
  });

  it('does not name one as the wall’s hardest sender to the other', async () => {
    const stats = (viewerId: string | null) =>
      ask('boardPresenceStats', viewerId, { args: `boardId: ${wallId}, boardUuid: "${WALL}"` });
    const answers = await Promise.all([ANNA, BEN, CARA, null].map(stats));
    const [holder] = [ANNA, BEN].filter((userId) => JSON.stringify(answers).includes(userId));
    expect(holder).toBeDefined();
    await block();
    expect(JSON.stringify(await stats(other(holder)))).not.toContain(holder);
    expect(JSON.stringify(await stats(CARA))).toContain(holder);
  });
});

describe('playlists', () => {
  it('leave a blocked author out of every way to find one', async () => {
    const board = `boardType: "kilter", layoutId: ${LAYOUT_ID}`;
    await expectHiddenBetween((viewerId) => ask('discoverPlaylists', viewerId, { args: `input: { ${board} }` }));
    await expectHiddenBetween((viewerId) =>
      ask('searchPlaylists', viewerId, { args: `input: { query: "blk-", ${board} }` }),
    );
    await expectHiddenBetween((viewerId) => ask('playlistCreators', viewerId, { args: `input: { ${board} }` }));
    await expectHiddenBetween((viewerId, userId) =>
      ask('userPublicPlaylists', viewerId, { args: `input: { userId: "${userId}" }` }),
    );
  });

  it('answer a direct link as they do for a playlist that is not there', async () => {
    await expectHiddenBetween((viewerId, userId) =>
      ask('playlist', viewerId, { args: `playlistId: "${playlistOf(userId)}"` }),
    );
    expect(await ask('playlist', BEN, { args: `playlistId: "${playlistOf(ANNA)}"` })).toBeNull();
    expect(await ask('playlist', BEN, { args: 'playlistId: "blocks-no-playlist"' })).toBeNull();
  });

  // No screen hands out these two roles yet, but the shared rule honours them.
  it.each(['editor', 'viewer'])(
    'close to a member (%s) who is in a block with the owner, and to no other member',
    async (role) => {
      const uuid = `blocks-playlist-with-${role}`;
      const [playlist] = await db
        .insert(schema.playlists)
        .values({ uuid, boardType: 'kilter', layoutId: LAYOUT_ID, name: 'Shared project list', isPublic: false })
        .returning({ id: schema.playlists.id });
      await db.insert(schema.playlistOwnership).values([
        { playlistId: playlist.id, userId: ANNA, role: 'owner' },
        { playlistId: playlist.id, userId: BEN, role },
        { playlistId: playlist.id, userId: CARA, role },
      ]);
      await db.insert(schema.playlistClimbs).values({ playlistId: playlist.id, climbUuid: CLIMB, angle: 40 });
      const readers = async () => {
        const opens = await Promise.all(
          [ANNA, BEN, CARA].map(async (viewerId) => {
            const detail = await ask('playlist', viewerId, { args: `playlistId: "${uuid}"` });
            const climbs = await runField('query', 'playlistClimbs', viewerId, {
              args: `input: { playlistId: "${uuid}" }`,
            });
            expect(climbs.errors.length === 0).toBe(detail !== null);
            return detail !== null;
          }),
        );
        return { owner: opens[0], blockedMember: opens[1], otherMember: opens[2] };
      };
      const open = { owner: true, blockedMember: true, otherMember: true };

      expect(await readers()).toEqual(open);
      for (const [blocker, blocked] of [
        [ANNA, BEN],
        [BEN, ANNA],
      ]) {
        await block(blocker, blocked);
        expect(await readers()).toEqual({ ...open, blockedMember: false });
        await clearBlocks();
        expect(await readers()).toEqual(open);
      }
      // Two members in a block lose each other, not somebody else's list.
      await block(BEN, CARA);
      expect(await readers()).toEqual(open);
    },
  );
});

describe('feeds', () => {
  // The ascent feeds never fill `isNoMatch`, blocked or not, so asking fails.
  const omit = ['isNoMatch'];

  it.each([
    ['followingAscentsFeed', '{ limit: 20 }'],
    ['activityFeed', '{ limit: 20 }'],
    ['crewFeed', '{ limit: 20 }'],
    ['sessionGroupedFeed', '{ followingOnly: true, includeDailyHighlights: true }'],
  ])('leave each out of the other’s %s', async (field, input) => {
    await expectHiddenBetween((viewerId) => ask(field, viewerId, { args: `input: ${input}`, omit }), {
      signedOut: false,
    });
  });

  it('leave each out of the other’s public feeds, and not out of the signed-out ones', async () => {
    for (const field of ['globalAscentsFeed', 'trendingFeed']) {
      await expectHiddenBetween((viewerId) => ask(field, viewerId, { args: 'input: { limit: 20 }', omit }));
    }
  });

  it('announce a new climb without its author', async () => {
    const newClimbs = (viewerId: string | null) =>
      ask('newClimbFeed', viewerId, { args: `input: { boardType: "kilter", layoutId: ${LAYOUT_ID} }` });
    await expectHiddenBetween(newClimbs);
    const climbs = JSON.stringify(await newClimbs(ANNA));
    // The climb is public and stays, under the setter name printed on it.
    expect(climbs).toContain(`setter ${BEN.toUpperCase()}`);
    expect(climbs).not.toContain(nameOf(BEN));
  });
});
