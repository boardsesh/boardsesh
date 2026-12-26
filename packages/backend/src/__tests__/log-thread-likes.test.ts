import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { transactionWithAfterCommit } from '../db/after-commit';
import { db } from '../db/client';
import { activityFeedQueries } from '../graphql/resolvers/social/activity-feed';
import { climbLogsQueries } from '../graphql/resolvers/social/climb-logs';
import { socialFeedQueries } from '../graphql/resolvers/social/feed';
import { sessionFeedQueries } from '../graphql/resolvers/social/session-feed';
import { socialVoteQueries } from '../graphql/resolvers/social/votes';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { tickQueries } from '../graphql/resolvers/ticks/queries';
import { onLog, onVideo } from '../services/hosted-beta/log-thread';
import { watchingSwitch } from '../services/hosted-beta/switches';
import { holdLikeCounts } from '../services/hosted-beta/thread-likes';
import { untilWaiting } from './helpers/climber-report-world';
import { logThreadWorld, type LogThreadWorld } from './helpers/log-thread-world';
import { keepVoteCounts } from './helpers/video-likes';

const { votes, voteCounts, hostedBetaVideos: videos } = schema;
let world: LogThreadWorld;
let dropTrigger: () => Promise<unknown>;

beforeAll(async () => {
  dropTrigger = await keepVoteCounts();
});
afterAll(() => dropTrigger());
beforeEach(async () => {
  world = await logThreadWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** What `vote_counts` says about a place, which the feeds sort by. It has to agree with the votes. */
async function expectCountsRight() {
  const real = await db
    .select({ entityType: votes.entityType, entityId: votes.entityId, upvotes: sql<number>`COUNT(*)::int` })
    .from(votes)
    .where(eq(votes.value, 1))
    .groupBy(votes.entityType, votes.entityId);
  const isHere = ({ entityId }: { entityId: string }) => [world.tickUuid, world.videoId].includes(entityId);
  const counted = await db
    .select({ entityType: voteCounts.entityType, entityId: voteCounts.entityId, upvotes: voteCounts.upvotes })
    .from(voteCounts);
  const byPlace = (rows: typeof counted) => rows.filter(isHere).sort((a, b) => a.entityId.localeCompare(b.entityId));
  expect(byPlace(counted)).toEqual(byPlace(real));
}

describe('one like for the log and its videos', () => {
  it('is written where they tap, answers for both, and goes from wherever they take it back', async () => {
    const { stranger } = world.people;
    await expect(world.like(world.video, 'stranger')).resolves.toMatchObject({
      ...world.video,
      upvotes: 1,
      userVote: 1,
    });
    await expect(world.likesAt(world.video)).resolves.toEqual([stranger]);
    await expect(world.likesAt(world.log)).resolves.toEqual([]);
    await expect(world.numbers('stranger')).resolves.toEqual(world.same(1, true, 0));
    // At the other end, under the id that was asked about.
    await expect(world.like(world.log, 'stranger')).resolves.toMatchObject({ ...world.log, upvotes: 0, userVote: 0 });
    await expect(world.likesAt(world.video)).resolves.toEqual([]);
    await expect(world.numbers('stranger')).resolves.toEqual(world.same(0, false, 0));
    await expectCountsRight();
  });

  it('counts somebody who liked both before as one, and takes both back at once', async () => {
    await world.giveLike(world.log, 'stranger');
    await world.giveLike(world.video, 'stranger');
    await world.giveLike(world.video, 'follower');
    await expect(world.numbers('stranger')).resolves.toEqual(world.same(2, true, 0));
    await expect(world.like(world.video, 'stranger')).resolves.toMatchObject({ upvotes: 1, userVote: 0 });
    await expect(world.likesAt(world.log)).resolves.toEqual([]);
    await expect(world.likesAt(world.video)).resolves.toEqual([world.people.follower]);
    await expectCountsRight();
  });

  it('is one for a second video on the log too, and for a video on no log its own', async () => {
    const second = onVideo(await world.addVideo({ tickUuid: world.tickUuid }));
    const alone = onVideo(await world.addVideo());
    await world.like(second, 'stranger');
    await expect(world.numbers('stranger')).resolves.toEqual(world.same(1, true, 0));
    await expect(world.like(alone, 'stranger')).resolves.toMatchObject({ upvotes: 1, userVote: 1 });
    await expect(world.like(world.video, 'stranger')).resolves.toMatchObject({ upvotes: 0 });
    await expect(world.likesAt(alone)).resolves.toEqual([world.people.stranger]);
  });

  it('takes the downvote of somebody from before a log took only likes', async () => {
    await world.giveLike(world.log, 'stranger', -1);
    await expect(world.like(world.log, 'stranger')).resolves.toMatchObject({ upvotes: 1, downvotes: 0, userVote: 1 });
    await expectCountsRight();
  });

  it.each(['log', 'video'] as const)(
    'asks before it holds the %s whether they can watch, and never after',
    async (end) => {
      let isHolding = false;
      const askedWhileHolding: boolean[] = [];
      const isOnFor = watchingSwitch.isOnFor;
      vi.spyOn(watchingSwitch, 'isOnFor').mockImplementation((userId) => {
        askedWhileHolding.push(isHolding);
        return isOnFor(userId);
      });
      const transaction = db.transaction.bind(db);
      vi.spyOn(db, 'transaction').mockImplementation(async (work, config) => {
        isHolding = true;
        return transaction(work, config).finally(() => (isHolding = false));
      });
      await expect(world.like(world[end], 'stranger')).resolves.toMatchObject({ upvotes: 1 });
      expect(askedWhileHolding).toContain(false);
      expect(askedWhileHolding).not.toContain(true);
    },
  );

  it('never asks whether they can watch for a log where they liked no video', async () => {
    const asked = vi.spyOn(watchingSwitch, 'isOnFor');
    const plain = onLog(await world.addLog(world.on));
    await world.giveLike(onVideo(await world.addVideo()), 'stranger');
    await expect(world.like(plain, 'stranger')).resolves.toMatchObject({ upvotes: 1, userVote: 1 });
    await expect(world.like(plain, 'stranger')).resolves.toMatchObject({ upvotes: 0, userVote: 0 });
    expect(asked).not.toHaveBeenCalled();
    // With a video there, that others liked. Nothing answers, and the like is there already.
    await world.giveLike(world.video, 'follower');
    let answer: (isOn: boolean) => void = () => {};
    asked.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const liking = world.like(world.log, 'stranger');
    await vi.waitFor(() => expect(world.likesAt(world.log)).resolves.toEqual([world.people.stranger]), {
      timeout: 5000,
    });
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    answer(false);
    await expect(liking).resolves.toMatchObject({ upvotes: 1, userVote: 1 });
  });

  it('is written on the log when they can’t watch any more, and leaves the one on the video', async () => {
    await world.giveLike(world.video, 'stranger');
    vi.spyOn(watchingSwitch, 'isOnFor').mockResolvedValue(false);
    await expect(world.like(world.log, 'stranger')).resolves.toMatchObject({ upvotes: 1, userVote: 1 });
    await expect(world.likesAt(world.log)).resolves.toEqual([world.people.stranger]);
    await expect(world.likesAt(world.video)).resolves.toEqual([world.people.stranger]);
  });

  it('is one when they tap both ends at the same moment', async () => {
    for (let round = 0; round < 8; round += 1) {
      await db.delete(votes);
      await Promise.all([world.like(world.log, 'stranger'), world.like(world.video, 'stranger')]);
      const rows = await db.select().from(votes).where(eq(votes.userId, world.people.stranger));
      // One of the two, or none when the second already saw the first and took it back.
      expect(rows.length).toBeLessThanOrEqual(1);
      await expectCountsRight();
    }
  });

  describe('and the other tap is through while this one waits', () => {
    const own = () => and(eq(votes.userId, world.people.stranger), eq(votes.value, 1));

    it('to look: takes that like back, also on a video they had not liked before', async () => {
      const { stranger } = world.people;
      const { liking } = await transactionWithAfterCommit(async (tx) => {
        await tx.select().from(schema.users).where(eq(schema.users.id, stranger)).for('update');
        const waits = world.like(world.log, 'stranger');
        await untilWaiting(1);
        await tx.insert(votes).values({ ...world.video, userId: stranger, value: 1 });
        return { liking: waits };
      });
      await expect(liking).resolves.toMatchObject({ upvotes: 0, userVote: 0 });
      await expect(db.select().from(votes).where(own())).resolves.toEqual([]);
    });

    it('to like: that one counts', async () => {
      const { liking } = await transactionWithAfterCommit(async (tx) => {
        await holdLikeCounts(tx, [world.log]);
        const waits = world.like(world.log, 'stranger');
        await untilWaiting(1);
        await tx.insert(votes).values({ ...world.video, userId: world.people.stranger, value: 1 });
        return { liking: waits };
      });
      await expect(liking).resolves.toMatchObject({ upvotes: 1, userVote: 1 });
      await expect(world.likesAt(world.video)).resolves.toEqual([world.people.stranger]);
      await expect(world.likesAt(world.log)).resolves.toEqual([]);
    });

    it('to take it back: it stays back', async () => {
      await world.giveLike(world.video, 'stranger');
      const { taking } = await transactionWithAfterCommit(async (tx) => {
        await holdLikeCounts(tx, [world.log]);
        const waits = world.like(world.log, 'stranger');
        await untilWaiting(1);
        await tx.delete(votes).where(own());
        return { taking: waits };
      });
      await expect(taking).resolves.toMatchObject({ upvotes: 0, userVote: 0 });
      await expect(db.select().from(votes).where(own())).resolves.toEqual([]);
    });
  });

  it('counts everybody who taps at the same moment', async () => {
    const people = ['stranger', 'follower', 'member', 'insider', 'setter', 'pending'] as const;
    await Promise.all(people.map((name, index) => world.like(index % 2 ? world.log : world.video, name)));
    await expect(world.numbers('signedOut')).resolves.toEqual(world.same(6, false, 0));
    await expectCountsRight();
    await Promise.all(people.slice(0, 4).map((name, index) => world.like(index % 2 ? world.video : world.log, name)));
    await expect(world.numbers('signedOut')).resolves.toEqual(world.same(2, false, 0));
    await expectCountsRight();
  });
});

describe('every number there is', () => {
  it('is the one that the open conversation shows', async () => {
    const { owner, follower } = world.people;
    const sessionId = 'session-' + world.tickUuid;
    await db
      .insert(schema.boardSessions)
      .values({ id: sessionId, boardPath: '/kilter/1/1/1/40', createdByUserId: owner });
    await db.update(schema.boardseshTicks).set({ sessionId }).where(eq(schema.boardseshTicks.uuid, world.tickUuid));
    await world.giveLike(world.log, 'follower');
    await world.giveLike(world.video, 'follower');
    await world.giveLike(world.video, 'member');
    await world.giveComment(world.log, 'follower', 'on the log');
    const parent = await world.giveComment(world.video, 'member', 'on the video');
    await world.giveComment(world.video, 'owner', 'a reply', parent.id);

    // The number has the replies in it, and the first page of the conversation has not.
    await expect(world.numbers('follower')).resolves.toEqual(world.same(2, true, 3));
    const { boardName: boardType, climbUuid } = world.on;
    const mine = await tickQueries.ticks(null, { input: { boardType, climbUuids: [climbUuid] } }, world.as('owner'));
    expect(mine).toMatchObject([{ uuid: world.tickUuid, upvotes: 2, commentCount: 3 }]);
    const onClimb = await climbLogsQueries.climbLogs(null, { input: { boardType, climbUuid } }, world.as('follower'));
    expect(onClimb.items).toMatchObject([{ uuid: world.tickUuid, upvotes: 2, userVote: 1, commentCount: 3 }]);
    const followed = await socialFeedQueries.followingClimbAscents(
      null,
      { input: { boardType, climbUuid } },
      world.as('follower'),
    );
    expect(followed.items).toMatchObject([{ uuid: world.tickUuid, upvotes: 2, commentCount: 3 }]);
    const session = await sessionFeedQueries.sessionDetail(null, { sessionId }, world.as('follower'));
    expect(session?.ticks).toMatchObject([{ uuid: world.tickUuid, upvotes: 2 }]);
    const [summary] = await socialVoteQueries.bulkVoteSummaries(
      null,
      { input: { entityType: 'tick', entityIds: [world.tickUuid] } },
      world.as('follower'),
    );
    expect(summary).toMatchObject({ upvotes: 2, userVote: 1 });

    await db.insert(schema.feedItems).values({
      recipientId: follower,
      actorId: owner,
      type: 'ascent',
      entityType: 'tick',
      entityId: world.tickUuid,
      metadata: {},
    });
    const feed = await activityFeedQueries.activityFeed(null, { input: {} }, world.as('follower'));
    expect(feed.items).toMatchObject([{ entityId: world.tickUuid, commentCount: 3 }]);
  });
});

describe('a like while something goes', () => {
  const isWaiting = sql`SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%for key share%'`;

  it('on a log that is being deleted finds no log, and leaves no like behind', async () => {
    let refused: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      const isIt = eq(schema.boardseshTicks.uuid, world.tickUuid);
      await tx.select().from(schema.boardseshTicks).where(isIt).for('update');
      refused = expect(world.like(world.log, 'stranger')).rejects.toThrow('Content not available');
      await vi.waitFor(async () => expect([...(await db.execute(isWaiting))]).toHaveLength(1), { timeout: 5000 });
      await tx.delete(schema.boardseshTicks).where(isIt);
    });
    await refused;
    await expect(world.likesAt(world.log)).resolves.toEqual([]);
  });

  it('goes with its log, and the video keeps its own', async () => {
    await world.like(world.log, 'stranger');
    await world.like(world.video, 'follower');
    const written = await world.giveComment(world.log, 'stranger', 'on the log');
    await db.insert(votes).values({
      userId: world.people.owner,
      entityType: 'comment',
      entityId: written.uuid,
      value: 1,
    });
    await tickMutations.deleteTick(null, { uuid: world.tickUuid }, world.as('owner'));
    await db.update(videos).set({ tickUuid: null }).where(eq(videos.id, world.videoId));
    await expect(world.numbers('stranger')).resolves.toMatchObject({ video: [1, false, 0], extras: null });
    await expect(world.likesAt(world.video)).resolves.toEqual([world.people.follower]);
    for (const entityId of [world.tickUuid, written.uuid]) {
      await expect(db.select().from(votes).where(eq(votes.entityId, entityId))).resolves.toEqual([]);
      await expect(db.select().from(voteCounts).where(eq(voteCounts.entityId, entityId))).resolves.toEqual([]);
      await expect(
        db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.entityId, entityId))),
      ).resolves.toEqual([]);
    }
  });
});
