import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { socialCommentMutations, socialCommentQueries } from '../graphql/resolvers/social/comments';
import { socialVoteMutations, socialVoteQueries } from '../graphql/resolvers/social/votes';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { forgetVideo } from '../services/hosted-beta/reports';
import { signedOut, viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { keepVoteCounts, like } from './helpers/video-likes';

const { votes, voteCounts, comments, notifications, hostedBetaVideos: videos } = schema;
const notAvailable = 'Content not available';

let world: ClimbVideoReviewWorld;
let dropTrigger: () => Promise<unknown>;
const as = (name: keyof ClimbVideoReviewWorld['people']) => viewer(world.people[name]);

const isOn = (videoId: string) => and(eq(votes.entityType, 'climb_video'), eq(votes.entityId, videoId));
const likesOf = async (videoId: string) => (await db.select().from(votes).where(isOn(videoId))).length;
/** What a climber's video list says about the likes, by video. */
async function likesInList(ctx: ConnectionContext) {
  const list = await climbVideoQueries.climbVideos(null, world.on, ctx);
  return Object.fromEntries(list.map(({ id, likeCount, viewerLiked }) => [id, [likeCount, viewerLiked]]));
}

beforeAll(async () => {
  dropTrigger = await keepVoteCounts();
});
afterAll(() => dropTrigger());

beforeEach(async () => {
  world = await climbVideoReviewWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('liking a video', () => {
  it('counts one like for each climber and takes it back the second time', async () => {
    const id = await world.addVideo();
    await expect(like(id, as('stranger'))).resolves.toMatchObject({ upvotes: 1, userVote: 1 });
    await expect(like(id, as('follower'))).resolves.toMatchObject({ upvotes: 2, userVote: 1 });
    // Their own video too, like a log.
    await expect(like(id, as('owner'))).resolves.toMatchObject({ upvotes: 3, userVote: 1 });
    await expect(like(id, as('stranger'))).resolves.toMatchObject({ upvotes: 2, userVote: 0 });
    await expect(likesOf(id)).resolves.toBe(2);
  });

  it('takes no downvote', async () => {
    const id = await world.addVideo();
    await expect(like(id, as('stranger'), -1)).rejects.toThrow('only support likes');
    await expect(likesOf(id)).resolves.toBe(0);
  });

  it.each<[string, Partial<typeof videos.$inferInsert>]>([
    ['uploading', { status: 'UPLOADING', generation: null, width: null, height: null }],
    ['being prepared', { status: 'PROCESSING', generation: null, width: null, height: null }],
    ['failed', { status: 'FAILED', failureReason: 'TOO_LONG' }],
    ['hidden for a check', { hiddenAt: new Date(), hiddenReason: 'DID_NOT_AGREE' }],
    ['taken down', { hiddenAt: new Date(), hiddenReason: 'ABUSE', takenDownAt: new Date() }],
    ['a clip from the pilot', { postedAt: null }],
    ['without its account', { userId: null }],
  ])('refuses one that is %s, its own climber too', async (_state, change) => {
    const id = await world.addVideo(change);
    for (const ctx of [as('stranger'), as('owner')]) {
      await expect(like(id, ctx)).rejects.toThrow(notAvailable);
    }
    await expect(likesOf(id)).resolves.toBe(0);
  });

  it('refuses whoever may not watch it', async () => {
    const id = await world.addVideo();
    await db.insert(schema.userBlocks).values({ blockerId: world.people.owner, blockedId: world.people.stranger });
    await db.insert(schema.userBlocks).values({ blockerId: world.people.setter, blockedId: world.people.owner });
    await world.report(id, 'NOT_THE_CLIMB', as('member'));
    for (const name of ['stranger', 'setter', 'member'] as const) {
      await expect(like(id, as(name))).rejects.toThrow(notAvailable);
    }
    await expect(like(id, signedOut())).rejects.toThrow('Authentication required');

    await db.insert(schema.userProfiles).values({ userId: world.people.owner, isPrivate: true });
    await expect(like(id, as('pending'))).rejects.toThrow(notAvailable);
    await expect(like(id, as('follower'))).resolves.toMatchObject({ upvotes: 1 });

    const onWall = await world.addVideo({}, await world.addClimb(world.onWall));
    await expect(like(onWall, as('follower'))).rejects.toThrow(notAvailable);
    await expect(like(onWall, as('insider'))).resolves.toMatchObject({ upvotes: 1 });
  });

  it('refuses an id that is no video, and a second spelling of one that is', async () => {
    const id = await world.addVideo();
    for (const wrong of ['nope', randomUUID(), id.toUpperCase(), ` ${id}`, `${id}:_all`]) {
      await expect(like(wrong, as('stranger'))).rejects.toThrow(notAvailable);
      await expect(
        socialVoteQueries.voteSummary(null, { entityType: 'climb_video', entityId: wrong }, as('stranger')),
      ).resolves.toMatchObject({ upvotes: 0 });
    }
    await expect(like(id, as('stranger'))).resolves.toMatchObject({ upvotes: 1 });
  });

  it('is closed together with watching', async () => {
    const id = await world.addVideo();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching=false');
    await expect(like(id, as('stranger'))).rejects.toThrow(notAvailable);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching');
    await expect(like(id, as('stranger'))).resolves.toMatchObject({ upvotes: 1 });
  });

  it('waits for a video that is on its way out, so a like can’t land after the others were deleted', async () => {
    const id = await world.addVideo();
    const isWaiting = sql`SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%hosted_beta_videos%'`;
    let refused: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(videos).set({ userId: null }).where(eq(videos.id, id));
      // Nobody else sees that yet, so this passes the first check and stops at the lock.
      refused = expect(like(id, as('stranger'))).rejects.toThrow(notAvailable);
      await vi.waitFor(async () => expect([...(await db.execute(isWaiting))]).toHaveLength(1), { timeout: 5000 });
    });
    await refused;
    await expect(likesOf(id)).resolves.toBe(0);
  });
});

describe('two likes from one climber at the same moment', () => {
  it.each(['climb_video', 'climb'] as const)('both answer with the one like that is there, on a %s', async (type) => {
    const entityId = type === 'climb' ? world.on.climbUuid : await world.addVideo();
    const { stranger } = world.people;
    const isWaiting = sql`SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'insert into "votes"%'`;
    const input = { entityType: type, entityId, value: 1 };
    let second: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.insert(votes).values({ userId: stranger, entityType: type, entityId, value: 1 });
      // It finds no like, because the first is not committed, and stops where it writes its own.
      second = expect(socialVoteMutations.vote(null, { input }, as('stranger'))).resolves.toMatchObject({
        upvotes: 1,
        userVote: 1,
      });
      await vi.waitFor(async () => expect([...(await db.execute(isWaiting))]).toHaveLength(1), { timeout: 5000 });
    });
    await second;
    await expect(db.select().from(votes).where(eq(votes.entityId, entityId))).resolves.toHaveLength(1);
  });
});

describe('likes in a list', () => {
  it('says how many there are and whether one is the viewer’s, in the same query', async () => {
    const [first, second, none] = [await world.addVideo(), await world.addVideo(), await world.addVideo()];
    // Straight into the table: the notice about a like is written later, and its
    // queries would end up among the counted ones below.
    const { stranger, follower } = world.people;
    await db.insert(votes).values(
      [
        { userId: stranger, entityId: first },
        { userId: follower, entityId: first },
        { userId: follower, entityId: second },
      ].map((vote) => ({ ...vote, entityType: 'climb_video' as const, value: 1 })),
    );

    await expect(likesInList(as('stranger'))).resolves.toEqual({
      [first]: [2, true],
      [second]: [1, false],
      [none]: [0, false],
    });
    await expect(likesInList(signedOut())).resolves.toEqual({
      [first]: [2, false],
      [second]: [1, false],
      [none]: [0, false],
    });

    const selects = vi.spyOn(db, 'select');
    await climbVideoQueries.climbVideos(null, world.on, as('stranger'));
    const forThree = selects.mock.calls.length;
    await db.delete(videos).where(inArray(videos.id, [first, second]));
    selects.mockClear();
    await climbVideoQueries.climbVideos(null, world.on, as('stranger'));
    expect(selects.mock.calls.length).toBe(forThree);
  });

  it('counts everyone, also somebody the viewer blocked, as on a log', async () => {
    const id = await world.addVideo();
    await like(id, as('stranger'));
    await db.insert(schema.userBlocks).values({ blockerId: world.people.follower, blockedId: world.people.stranger });
    await expect(likesInList(as('follower'))).resolves.toEqual({ [id]: [1, false] });
  });

  it('answers the shared vote queries only for videos that this viewer may watch', async () => {
    const [open, closed] = [await world.addVideo(), await world.addVideo()];
    await like(open, as('stranger'));
    await like(closed, as('stranger'));
    await db.update(videos).set({ hiddenAt: new Date(), hiddenReason: 'ABUSE' }).where(eq(videos.id, closed));
    const input = { entityType: 'climb_video', entityIds: [open, closed, 'nope'] };
    const summaries = await socialVoteQueries.bulkVoteSummaries(null, { input }, as('stranger'));
    expect(summaries.map(({ upvotes, userVote }) => [upvotes, userVote])).toEqual([
      [1, 1],
      [0, 0],
      [0, 0],
    ]);
  });
});

describe('comments on a video', () => {
  const entityOf = (entityId: string) => ({ entityType: 'climb_video', entityId });

  it('can’t be written yet, and the thread reads as empty', async () => {
    const id = await world.addVideo();
    const input = { ...entityOf(id), body: 'Nice' };
    await expect(socialCommentMutations.addComment(null, { input }, as('stranger'))).rejects.toThrow(
      'Videos take no comments yet',
    );
    await expect(db.select().from(comments).where(eq(comments.entityId, id))).resolves.toEqual([]);
    await expect(socialCommentQueries.comments(null, { input: entityOf(id) }, as('stranger'))).resolves.toMatchObject({
      comments: [],
      totalCount: 0,
    });
  });

  it('would stay under the video, and out of the feed of everybody’s comments', async () => {
    const id = await world.addVideo();
    const { stranger, setter } = world.people;
    const body = 'Only here ' + id;
    const rows = [entityOf(id), { entityType: 'climb', entityId: world.on.climbUuid }].map((on) => ({
      ...on,
      entityType: on.entityType as schema.SocialEntityType,
      uuid: randomUUID(),
      userId: stranger,
      body,
    }));
    await db.insert(comments).values(rows);
    const thread = await socialCommentQueries.comments(null, { input: entityOf(id) }, as('follower'));
    expect(thread.comments.map(({ uuid }) => uuid)).toEqual([rows[0].uuid]);
    for (const reader of [viewer(setter), as('owner'), signedOut()]) {
      const feed = await socialCommentQueries.globalCommentFeed(null, { input: { limit: 50 } }, reader);
      const shown = feed.comments.filter((comment) => comment.body === body).map(({ uuid }) => uuid);
      expect(shown).toEqual([rows[1].uuid]);
    }
  });
});

describe('when a video goes', () => {
  /** A video with a like, a comment, a like on that comment and a notice about each. */
  async function addTalkedAbout() {
    const id = await world.addVideo();
    const { owner, stranger } = world.people;
    await like(id, as('stranger'));
    const [comment] = await db
      .insert(comments)
      .values({ uuid: randomUUID(), userId: stranger, entityType: 'climb_video', entityId: id, body: 'Nice' })
      .returning();
    await db.insert(votes).values({ userId: owner, entityType: 'comment', entityId: comment.uuid, value: 1 });
    await vi.waitFor(async () => expect(await noticesAbout(id)).toHaveLength(1));
    const about = { uuid: '', actorId: owner, recipientId: stranger };
    await db.insert(notifications).values([
      { ...about, uuid: randomUUID(), type: 'vote_on_comment', entityType: 'comment', entityId: comment.uuid },
      {
        ...about,
        uuid: randomUUID(),
        type: 'comment_reply',
        entityType: 'climb_video',
        entityId: id,
        commentId: comment.id,
      },
    ]);
    return { id, ids: [id, comment.uuid] };
  }
  const noticesAbout = (id: string) => db.select().from(notifications).where(eq(notifications.entityId, id));
  /** How much there is about these ids: votes, counts, comments, and notices with an entity. */
  async function left(ids: string[]) {
    const notices = await db.select().from(notifications).where(inArray(notifications.entityId, ids));
    return [
      (await db.select().from(votes).where(inArray(votes.entityId, ids))).length,
      (await db.select().from(voteCounts).where(inArray(voteCounts.entityId, ids))).length,
      (await db.select().from(comments).where(inArray(comments.entityId, ids))).length,
      notices.filter(({ entityType }) => entityType !== null).length,
    ];
  }

  it('takes everything about it along, and leaves another video and the answers to reports', async () => {
    const gone = await addTalkedAbout();
    const kept = await addTalkedAbout();
    await world.report(gone.id, 'OTHER', as('member'), 'Look at this one');
    await db.update(videos).set({ userId: null }).where(eq(videos.id, gone.id));
    await forgetVideo(gone.id);

    await expect(world.row(gone.id)).resolves.toBeUndefined();
    await expect(left(gone.ids)).resolves.toEqual([0, 0, 0, 0]);
    await expect(left(kept.ids)).resolves.toEqual([2, 2, 1, 3]);
    await expect(world.heardBy(world.people.member)).resolves.toEqual([['climb_video_report_resolved', 'GONE']]);
  });

  it('does so when the climber deletes their account, and a deleted account takes its likes along', async () => {
    const { id, ids } = await addTalkedAbout();
    await like(id, as('follower'));
    await db.delete(schema.users).where(eq(schema.users.id, world.people.follower));
    await expect(likesInList(signedOut())).resolves.toEqual({ [id]: [1, false] });

    await db.delete(schema.users).where(eq(schema.users.id, world.people.owner));
    await vi.waitFor(async () => {
      await runHostedBetaCleanup();
      await expect(world.row(id)).resolves.toBeUndefined();
    });
    await expect(left(ids)).resolves.toEqual([0, 0, 0, 0]);
  });
});
