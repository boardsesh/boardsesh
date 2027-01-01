import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { socialCommentQueries } from '../graphql/resolvers/social/comments';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { releaseTakenDownVideos } from '../services/hosted-beta/take-down';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { holdLikeCounts } from '../services/hosted-beta/thread-likes';
import { logThreadWorld, type LogThreadWorld } from './helpers/log-thread-world';
import { agreeToRules } from './helpers/video-comments';
import { keepVoteCounts } from './helpers/video-likes';

// What becomes of the likes and comments when one end goes.

const { comments, commentReports, hostedBetaVideos: videos, notifications, votes, voteCounts } = schema;
let world: LogThreadWorld;
let dropTrigger: () => Promise<unknown>;

beforeAll(async () => {
  dropTrigger = await keepVoteCounts();
});
afterAll(() => dropTrigger());
beforeEach(async () => {
  world = await logThreadWorld();
  await agreeToRules(Object.values(world.people));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const remove = (id = world.videoId) => climbVideoMutations.deleteClimbVideo(null, { id }, world.as('owner'));
const countAt = async (entityId: string) =>
  (await db.select().from(voteCounts).where(eq(voteCounts.entityId, entityId))).map(({ upvotes }) => upvotes);
/** Everything that still names this video, in any table that has no foreign key to it. */
async function leftOf(videoId: string) {
  const rows = await Promise.all(
    [votes, voteCounts, comments, commentReports, notifications].map((table) =>
      db.select({ entityId: table.entityId }).from(table).where(eq(table.entityId, videoId)),
    ),
  );
  return rows.flat().length;
}
async function report(comment: typeof comments.$inferSelect) {
  const { uuid: commentUuid, userId: authorId, entityType, entityId, body: seenBody } = comment;
  const reporterId = world.people.insider;
  await db
    .insert(commentReports)
    .values({ commentUuid, authorId, entityType, entityId, reporterId, reason: 'ABUSE', seenBody });
}

/** Likes and comments at both ends, some from the same people, with a reply and a report. */
async function talk() {
  await world.giveLike(world.log, 'follower');
  await world.giveLike(world.video, 'follower');
  await world.giveLike(world.video, 'stranger');
  await world.giveLike(world.log, 'member', -1);
  await world.giveLike(world.video, 'member');
  await world.giveComment(world.log, 'follower', 'on the log');
  const parent = await world.giveComment(world.video, 'stranger', 'on the video');
  const reply = await world.giveComment(world.video, 'owner', 'a reply', parent.id);
  await report(parent);
  return { parent, reply };
}

describe('when the climber deletes the video', () => {
  it.each([undefined, 'public'])('keeps the conversation on a public log in %s mode', async (mode) => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', mode);
    const { parent } = await talk();
    const { follower, stranger, member } = world.people;
    await expect(world.numbers('signedOut')).resolves.toEqual(world.same(3, false, 3));
    await expect(remove()).resolves.toBe(true);

    await expect(world.row(world.videoId)).resolves.toBeUndefined();
    await expect(world.numbers('signedOut')).resolves.toMatchObject({ logSummary: [3, false], extras: [3, false, 3] });
    await expect(world.likesAt(world.log)).resolves.toEqual([follower, stranger, member].sort());
    await expect(countAt(world.tickUuid)).resolves.toEqual([3]);
    // The first page has the two comments, and the reply is still under its own.
    await expect(world.read(world.log, 'follower')).resolves.toEqual(['on the log', 'on the video']);
    const input = { ...world.log, parentCommentUuid: parent.uuid };
    const { comments: replies } = await socialCommentQueries.comments(null, { input }, world.as('follower'));
    expect(replies.map(({ body }) => body)).toEqual(['a reply']);
    await expect(leftOf(world.videoId)).resolves.toBe(0);
  });

  it('a report about one of the comments goes along and stays open', async () => {
    const { parent } = await talk();
    await remove();
    await expect(
      db.select().from(commentReports).where(eq(commentReports.commentUuid, parent.uuid)),
    ).resolves.toMatchObject([{ ...world.log, resolvedAt: null }]);
    await expect(world.read(world.log, 'insider')).resolves.toEqual(['on the log']);
  });

  it('what they wrote is a comment on a log from then on, also in the feed of comments', async () => {
    await talk();
    const inFeed = async () => {
      const { comments: feed } = await socialCommentQueries.globalCommentFeed(
        null,
        { input: {} },
        world.as('follower'),
      );
      const ours = [world.tickUuid, world.videoId];
      return feed.filter(({ entityId }) => ours.includes(entityId)).map(({ body, entityType }) => [body, entityType]);
    };
    await expect(inFeed()).resolves.toEqual([['on the log', 'tick']]);
    await remove();
    await expect(inFeed()).resolves.toEqual([
      ['a reply', 'tick'],
      ['on the video', 'tick'],
      ['on the log', 'tick'],
    ]);
  });

  it('leaves the other videos on the log theirs', async () => {
    const second = await world.addVideo({ tickUuid: world.tickUuid });
    const there = { ...world.video, entityId: second };
    await talk();
    await world.giveLike(there, 'setter');
    await world.giveComment(there, 'setter', 'on the second');
    await remove();
    await expect(world.likesAt(there)).resolves.toEqual([world.people.setter]);
    await expect(world.logExtras([world.tickUuid], 'stranger')).resolves.toMatchObject([
      { likeCount: 4, viewerLiked: true, commentCount: 4, videoCount: 1 },
    ]);
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      'it is hidden for a check',
      () =>
        db
          .update(videos)
          .set({ hiddenAt: new Date(), hiddenReason: 'DID_NOT_AGREE' })
          .where(eq(videos.id, world.videoId)),
    ],
    ['it is on no log', () => db.update(videos).set({ tickUuid: null }).where(eq(videos.id, world.videoId))],
    [
      'it names a log of somebody else',
      async () => {
        const tickUuid = await world.addLog(world.on, { userId: world.people.setter });
        await db.update(videos).set({ tickUuid }).where(eq(videos.id, world.videoId));
      },
    ],
  ])('all of it goes with the video when %s', async (_name, change) => {
    const { parent, reply } = await talk();
    await change();
    await remove();
    await expect(leftOf(world.videoId)).resolves.toBe(0);
    await expect(world.likesAt(world.log)).resolves.toEqual([world.people.follower]);
    await expect(world.read(world.log, 'follower')).resolves.toEqual(['on the log']);
    await expect(
      db
        .select()
        .from(comments)
        .where(inArray(comments.uuid, [parent.uuid, reply.uuid])),
    ).resolves.toEqual([]);
  });

  it('all of it goes with the video where the climber goes unnamed: a comment can hold the name', async () => {
    const onWall = await world.addClimb(world.onWall);
    await world.letOnWall([world.people.owner]);
    const tickUuid = await world.addLog(onWall);
    const videoId = await world.addVideo({ tickUuid }, onWall);
    await world.giveComment({ ...world.video, entityId: videoId }, 'setter', 'nice one, Olivia');
    await db.insert(schema.userProfiles).values({ userId: world.people.owner, anonymousOnForeignBoards: true });
    await remove(videoId);
    await expect(leftOf(videoId)).resolves.toBe(0);
    await expect(leftOf(tickUuid)).resolves.toBe(0);
  });

  it.each(['only_me', 'followers'] as const)('keeps the public video thread off a %s log', async (audience) => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'public');
    await world.setAudience(world.tickUuid, audience);
    await world.giveComment(world.log, 'owner', 'the log');
    await world.giveComment(world.video, 'stranger', 'the video');
    await world.giveLike(world.video, 'stranger');
    await expect(world.read(world.video, 'stranger')).resolves.toEqual(['the video']);
    await remove();
    await expect(leftOf(world.videoId)).resolves.toBe(0);
    await expect(world.likesAt(world.log)).resolves.toEqual([]);
    await expect(world.read(world.log, 'owner')).resolves.toEqual(['the log']);
  });

  it('does not transfer a restricted video thread onto a public log', async () => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'public');
    await world.giveComment(world.video, 'owner', 'on my video');
    await db.update(schema.boardClimbs).set({ isHidden: true }).where(eq(schema.boardClimbs.uuid, world.on.climbUuid));
    await remove();
    await expect(leftOf(world.videoId)).resolves.toBe(0);
    await expect(leftOf(world.tickUuid)).resolves.toBe(0);
  });

  it('goes to a log that nobody else may read, and stays closed there', async () => {
    await talk();
    await world.setAudience(world.tickUuid, 'only_me');
    await remove();
    await expect(world.numbers('stranger')).resolves.toEqual(world.nothing);
    await expect(world.read(world.log, 'stranger')).resolves.toEqual([]);
    await expect(world.read(world.log, 'owner')).resolves.toEqual(['on the log', 'on the video']);
  });
});

it('goes with a video that was taken down thirty days ago', async () => {
  await talk();
  const longAgo = new Date(Date.now() - 31 * 86_400_000);
  await db
    .update(videos)
    .set({ hiddenAt: longAgo, takenDownAt: longAgo, hiddenReason: 'ABUSE' })
    .where(eq(videos.id, world.videoId));
  await releaseTakenDownVideos(new Date());
  await vi.waitFor(async () => {
    await runHostedBetaCleanup();
    await expect(world.row(world.videoId)).resolves.toBeUndefined();
  });
  await expect(leftOf(world.videoId)).resolves.toBe(0);
  await expect(world.likesAt(world.log)).resolves.toEqual([world.people.follower]);
});

describe('somebody writes while the video goes', () => {
  const lockWaits = (query: string) => sql`SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${query}`;

  it('and what they wrote is on the log or refused, and never lost', async () => {
    const people = ['stranger', 'follower', 'member', 'setter', 'insider', 'pending'] as const;
    for (let round = 0; round < 5; round += 1) {
      const videoId = await world.addVideo({ tickUuid: world.tickUuid });
      const video = { ...world.video, entityId: videoId };
      const bodies = people.map((name) => `${name} ${round}`);
      await db.delete(votes);
      const [removed, ...written] = await Promise.allSettled([
        remove(videoId),
        ...people.map((name, index) => world.comment(video, name, bodies[index])),
        ...people.map((name, index) => world.like(index % 2 ? world.log : video, name)),
      ]);
      expect(removed.status).toBe('fulfilled');
      const accepted = bodies.filter((_, index) => written[index].status === 'fulfilled').sort();
      const there = await db.select().from(comments).where(inArray(comments.body, bodies));
      expect(there.map(({ body }) => body).sort()).toEqual(accepted);
      const liked = people.filter((_, index) => written[people.length + index].status === 'fulfilled');
      await expect(world.likesAt(world.log)).resolves.toEqual(liked.map((name) => world.people[name]).sort());
      await expect(countAt(world.tickUuid)).resolves.toEqual(liked.length > 0 ? [liked.length] : []);
      await expect(leftOf(videoId)).resolves.toBe(0);
    }
  });

  it('and a like on the log that isn’t there yet is counted with the ones that come from the video', async () => {
    await world.giveLike(world.video, 'stranger');
    let removed: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await holdLikeCounts(tx, [world.log, world.video]);
      await tx.insert(votes).values({ ...world.log, userId: world.people.follower, value: 1 });
      removed = remove();
      await vi.waitFor(async () => expect([...(await db.execute(lockWaits('%')))]).toHaveLength(1), { timeout: 5000 });
    });
    await expect(removed).resolves.toBe(true);
    await expect(countAt(world.tickUuid)).resolves.toEqual([2]);
  });

  it('or puts it on another log first, and then that one gets it', async () => {
    await talk();
    const other = await world.addLog(world.on);
    let removed: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(videos).set({ tickUuid: other }).where(eq(videos.id, world.videoId));
      // It read the first log already, and waits for the row.
      removed = remove();
      await vi.waitFor(
        async () => expect([...(await db.execute(lockWaits('%hosted_beta_videos%for update%')))]).toHaveLength(1),
        { timeout: 5000 },
      );
    });
    await expect(removed).resolves.toBe(true);
    await expect(world.read(world.log, 'follower')).resolves.toEqual(['on the log']);
    await expect(world.read({ ...world.log, entityId: other }, 'follower')).resolves.toEqual(['on the video']);
    await expect(leftOf(world.videoId)).resolves.toBe(0);
  });

  it('or deletes the log at the same moment, and nothing is left at either end', async () => {
    for (let round = 0; round < 5; round += 1) {
      const tickUuid = await world.addLog(world.on);
      const videoId = await world.addVideo({ tickUuid });
      await world.giveLike({ ...world.video, entityId: videoId }, 'stranger');
      await world.giveComment({ ...world.video, entityId: videoId }, 'stranger', 'Nice');
      await Promise.all([remove(videoId), tickMutations.deleteTick(null, { uuid: tickUuid }, world.as('owner'))]);
      await expect(leftOf(videoId)).resolves.toBe(0);
      await expect(leftOf(tickUuid)).resolves.toBe(0);
    }
  });
});

describe('when the climber changes which log it is on', () => {
  it('a video takes its own part along to another log, and leaves the rest', async () => {
    await talk();
    const other = await world.addLog(world.on);
    await climbVideoMutations.setClimbVideoLog(null, { id: world.videoId, tickUuid: other }, world.as('owner'));
    await expect(world.read(world.log, 'follower')).resolves.toEqual(['on the log']);
    await expect(world.read({ ...world.log, entityId: other }, 'follower')).resolves.toEqual(['on the video']);
    await expect(world.logExtras([world.tickUuid, other], 'follower')).resolves.toMatchObject([
      { likeCount: 1, viewerLiked: true, commentCount: 1, videoCount: 0 },
      { likeCount: 3, viewerLiked: true, commentCount: 2, videoCount: 1 },
    ]);
  });

  it('a video that stays up after its log is deleted keeps its own part, and nothing else is left', async () => {
    await talk();
    await tickMutations.deleteTick(null, { uuid: world.tickUuid }, world.as('owner'));
    await expect(world.read(world.video, 'follower')).resolves.toEqual(['on the video']);
    await expect(world.numbers('follower')).resolves.toMatchObject({ extras: null, video: [3, true, 2] });
    await expect(leftOf(world.tickUuid)).resolves.toBe(0);
  });

  it('a video that goes with its log takes everything with it', async () => {
    await talk();
    await tickMutations.deleteTick(null, { uuid: world.tickUuid, withVideos: true }, world.as('owner'));
    await vi.waitFor(async () => {
      await runHostedBetaCleanup();
      await expect(world.row(world.videoId)).resolves.toBeUndefined();
    });
    await expect(leftOf(world.videoId)).resolves.toBe(0);
    await expect(leftOf(world.tickUuid)).resolves.toBe(0);
  });
});
