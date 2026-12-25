import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext, SocialEvent } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import type { EventBroker } from '../events/event-broker';
import { publishSocialEvent } from '../events';
import { NotificationWorker } from '../events/notification-worker';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { socialCommentMutations, socialCommentQueries } from '../graphql/resolvers/social/comments';
import { pubsub } from '../pubsub/index';
import { signedOut, viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { agreeToRules, comment, commentCounts, switchCommentsOn, thread, writeComment } from './helpers/video-comments';

const { comments, feedItems, hostedBetaVideos: videos, notifications, userBlocks, votes } = schema;

let world: ClimbVideoReviewWorld;
const as = (name: keyof ClimbVideoReviewWorld['people']) => viewer(world.people[name]);
const remove = (commentUuid: string, ctx: ConnectionContext) =>
  climbVideoMutations.removeCommentFromClimbVideo(null, { commentUuid }, ctx);
const rowOf = async (uuid: string) => (await db.select().from(comments).where(eq(comments.uuid, uuid)))[0];
const heard = async (userId: string) =>
  (await world.noticesOf(userId)).map(({ type, entityType, commentBody, climbUuid }) => ({
    type,
    entityType,
    commentBody,
    climbUuid,
  }));

/** Hands an event to the worker, the way it goes in production. */
let work: (event: SocialEvent) => Promise<void>;

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  switchCommentsOn();
  await agreeToRules(Object.values(world.people));
  const broker = { startConsumer: (consume: typeof work) => void (work = consume) };
  new NotificationWorker(broker as unknown as EventBroker).start();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('taking a comment off your own video', () => {
  it('takes it away for everybody, with its likes and what was said about it', async () => {
    const id = await world.addVideo();
    const { stranger, follower } = world.people;
    const { uuid, id: rowId } = await writeComment(id, stranger);
    await db.insert(votes).values({ userId: follower, entityType: 'comment', entityId: uuid, value: 1 });
    const about = { actorId: follower, recipientId: stranger };
    await db.insert(notifications).values([
      { ...about, uuid: randomUUID(), type: 'vote_on_comment', entityType: 'comment', entityId: uuid },
      {
        ...about,
        uuid: randomUUID(),
        type: 'comment_reply',
        entityType: 'climb_video',
        entityId: id,
        commentId: rowId,
      },
    ]);
    const live = vi.spyOn(pubsub, 'publishCommentEvent');
    await expect(remove(uuid, as('owner'))).resolves.toBe(true);

    await expect(rowOf(uuid)).resolves.toBeUndefined();
    await expect(db.select().from(votes).where(eq(votes.entityId, uuid))).resolves.toEqual([]);
    // Its writer isn't told either.
    await expect(heard(stranger)).resolves.toEqual([]);
    expect(live).toHaveBeenCalledWith(
      `climb_video:${id}`,
      expect.objectContaining({ __typename: 'CommentDeleted', commentUuid: uuid, authorUserId: stranger }),
    );
  });

  it('keeps the replies under an empty place, as when its writer deletes it', async () => {
    const id = await world.addVideo();
    const first = await writeComment(id, world.people.stranger);
    await writeComment(id, world.people.follower, 'Still here', first.id);
    await expect(remove(first.uuid, as('owner'))).resolves.toBe(true);
    await expect(remove(first.uuid, as('owner'))).resolves.toBe(true);
    await expect(thread(id, signedOut())).resolves.toEqual([null]);
    await expect(thread(id, signedOut(), first.uuid)).resolves.toEqual(['Still here']);
    await expect(commentCounts(world.on, signedOut())).resolves.toEqual({ [id]: 1 });
    await expect(comment(id, as('setter'), 'Me too', first.uuid)).rejects.toThrow('Cannot reply to a deleted comment');
  });

  it('is only for the climber who posted that video, with one answer for everybody else', async () => {
    const [id, detached] = [await world.addVideo(), await world.addVideo({ userId: null })];
    const [onVideo, left] = [
      await writeComment(id, world.people.stranger),
      await writeComment(detached, world.people.stranger),
    ];
    const onClimb = randomUUID();
    const { climbUuid } = await world.addClimb({ userId: world.people.owner });
    const { stranger } = world.people;
    await db
      .insert(comments)
      .values({ uuid: onClimb, userId: stranger, entityType: 'climb', entityId: climbUuid, body: 'Nice' });
    const missing = refusedWith('NOT_FOUND');
    for (const name of ['stranger', 'setter', 'follower'] as const) {
      await expect(remove(onVideo.uuid, as(name))).rejects.toMatchObject(missing);
    }
    // An admin has the reports for that.
    await expect(remove(onVideo.uuid, world.admin)).rejects.toMatchObject(missing);
    for (const uuid of [onClimb, left.uuid, randomUUID()]) {
      await expect(remove(uuid, as('owner'))).rejects.toMatchObject(missing);
    }
    await expect(remove(onVideo.uuid, signedOut())).rejects.toThrow('Authentication required');
    const kept = await db
      .select()
      .from(comments)
      .where(inArray(comments.uuid, [onVideo.uuid, left.uuid, onClimb]));
    expect(kept.map(({ deletedAt }) => deletedAt)).toEqual([null, null, null]);
  });

  it('works while the video is hidden, everything is off or the writer blocked them', async () => {
    const id = await world.addVideo({ hiddenAt: new Date(), hiddenReason: 'ABUSE' });
    const { uuid } = await writeComment(id, world.people.stranger);
    await db.insert(userBlocks).values({ blockerId: world.people.stranger, blockedId: world.people.owner });
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(remove(uuid, as('owner'))).resolves.toBe(true);
  });
});

it('takes the words of a comment with replies out of the inboxes and feeds, whoever deletes it', async () => {
  const { stranger, follower, setter } = world.people;
  const on = { entityType: 'climb', entityId: world.on.climbUuid, body: 'Take this back' };
  const { uuid } = await socialCommentMutations.addComment(null, { input: on }, as('stranger'));
  await vi.waitFor(async () => expect(await heard(setter)).toMatchObject([{ commentBody: 'Take this back' }]));
  await socialCommentMutations.addComment(
    null,
    { input: { ...on, body: 'Ok', parentCommentUuid: uuid } },
    as('follower'),
  );
  await db
    .insert(feedItems)
    .values({ recipientId: follower, actorId: stranger, type: 'comment', entityType: 'comment', entityId: uuid });
  await socialCommentMutations.deleteComment(null, { commentUuid: uuid }, as('stranger'));
  await expect(rowOf(uuid)).resolves.toMatchObject({ deletedAt: expect.any(Date) });
  await expect(db.select().from(feedItems).where(eq(feedItems.entityId, uuid))).resolves.toEqual([]);
  expect((await heard(setter)).filter(({ commentBody }) => commentBody === 'Take this back')).toEqual([]);
});

describe('who hears of a comment on a video', () => {
  const replied = (videoId: string, commentUuid: string, parentCommentId: string, actorId: string): SocialEvent => ({
    type: 'comment.reply',
    actorId,
    entityType: 'climb_video',
    entityId: videoId,
    timestamp: Date.now(),
    metadata: { commentUuid, parentCommentId },
  });

  it.each([
    ['the worker', (event: SocialEvent) => work(event)],
    ['the backend itself, without Redis', publishSocialEvent],
  ] as const)(
    '%s tells who is answered of the reply, with the climb, and the climber who posted the video of a comment',
    async (_writer, send) => {
      const id = await world.addVideo();
      const { stranger, follower, owner } = world.people;
      const first = await writeComment(id, stranger);
      const reply = await writeComment(id, follower, 'Me too', first.id);
      await send(replied(id, reply.uuid, first.uuid, follower));
      await expect(heard(stranger)).resolves.toEqual([
        { type: 'comment_reply', entityType: 'climb_video', commentBody: 'Me too', climbUuid: world.on.climbUuid },
      ]);
      // The climber who posted it hears of a comment on it.
      await expect(heard(owner)).resolves.toMatchObject([{ type: 'comment_on_climb_video', commentBody: 'Me too' }]);
    },
  );

  it('tells nobody who may not watch it now, and hides what they heard before', async () => {
    const [open, closed] = [await world.addVideo(), await world.addVideo()];
    const { stranger, follower, owner } = world.people;
    const [first, second] = [await writeComment(open, stranger), await writeComment(closed, stranger)];
    const reply = await writeComment(open, follower, 'Me too', first.id);
    await work(replied(open, reply.uuid, first.uuid, follower));
    await expect(heard(stranger)).resolves.toHaveLength(1);

    await db.insert(userBlocks).values({ blockerId: owner, blockedId: stranger });
    await expect(heard(stranger)).resolves.toEqual([]);
    const late = await writeComment(closed, follower, 'Too late', second.id);
    await work(replied(closed, late.uuid, second.uuid, follower));
    await expect(db.select().from(notifications).where(eq(notifications.entityId, closed))).resolves.toEqual([]);
  });

  it('keeps it out of the feed of everybody’s comments and of the followers', async () => {
    const id = await world.addVideo();
    const { uuid } = await comment(id, as('owner'), 'Only here');
    await work({
      type: 'comment.created',
      actorId: world.people.owner,
      entityType: 'climb_video',
      entityId: id,
      timestamp: Date.now(),
      metadata: { commentUuid: uuid },
    });
    for (const reader of [as('follower'), as('owner'), signedOut()]) {
      const feed = await socialCommentQueries.globalCommentFeed(null, { input: { limit: 50 } }, reader);
      expect(feed.comments.filter(({ entityType }) => entityType === 'climb_video')).toEqual([]);
    }
    await expect(db.select().from(feedItems).where(eq(feedItems.entityId, uuid))).resolves.toEqual([]);
    await expect(db.select().from(videos).where(eq(videos.id, id))).resolves.toHaveLength(1);
  });
});
