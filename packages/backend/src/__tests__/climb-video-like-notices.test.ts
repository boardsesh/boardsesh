import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type * as GraphQLModule from 'graphql';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext, SocialEvent } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { publishSocialEvent } from '../events';
import type { EventBroker } from '../events/event-broker';
import { fanoutCommentFeedItems } from '../events/feed-fanout';
import { NotificationWorker } from '../events/notification-worker';
import { schema as graphqlSchema } from '../graphql/index';
import { socialNotificationMutations } from '../graphql/resolvers/social/notifications';
import { pubsub } from '../pubsub/index';
import { viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { like } from './helpers/video-likes';

// The schema was built with the CJS copy of graphql, so run it with the same one.
const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;
const { notifications, votes, hostedBetaVideos: videos } = schema;

let world: ClimbVideoReviewWorld;
const as = (name: keyof ClimbVideoReviewWorld['people']) => viewer(world.people[name]);

/** Hands an event to the worker, the way it goes in production. */
let work: (event: SocialEvent) => Promise<void>;
const writers = [
  ['the worker', (event: SocialEvent) => work(event)],
  ['the backend itself, without Redis', publishSocialEvent],
] as const;

const liked = (videoId: string, actorId: string): SocialEvent => ({
  type: 'vote.cast',
  actorId,
  entityType: 'climb_video',
  entityId: videoId,
  timestamp: Date.now(),
  metadata: { value: '1' },
});
const rowsAbout = (videoId: string) =>
  db.select().from(notifications).where(eq(notifications.entityId, videoId)).orderBy(notifications.id);

/** The likes in the owner's inbox: the list, the groups and the number on the bell. */
async function inbox(ctx: ConnectionContext = as('owner')) {
  const climb = 'climbName climbUuid boardType';
  const source = `{ unreadNotificationCount
    notifications { notifications { type entityType entityId actorId ${climb} } }
    groupedNotifications { groups { type entityType entityId actorCount actors { displayName } isRead ${climb} climbLayoutId } } }`;
  const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: ctx });
  expect(errors).toBeUndefined();
  const answer = JSON.parse(JSON.stringify(data));
  return {
    unread: answer.unreadNotificationCount,
    list: answer.notifications.notifications,
    groups: answer.groupedNotifications.groups,
  };
}
const nothing = { unread: 0, list: [], groups: [] };

/** A like and the notice about it, without the event of the like itself in between. */
async function likeAndTell(videoId: string, name: keyof ClimbVideoReviewWorld['people']) {
  const userId = world.people[name];
  await db.insert(votes).values({ userId, entityType: 'climb_video', entityId: videoId, value: 1 });
  await work(liked(videoId, userId));
}

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  const broker = { startConsumer: (consume: typeof work) => void (work = consume) };
  new NotificationWorker(broker as unknown as EventBroker).start();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('tells the climber once, in one line for each video, with the climb', async () => {
  const [first, second] = [await world.addVideo(), await world.addVideo()];
  await like(first, as('stranger'));
  await like(first, as('follower'));
  await like(second, as('stranger'));
  await vi.waitFor(async () => expect((await inbox()).unread).toBe(3), { timeout: 10_000 });

  const climb = {
    climbName: 'Climb ' + world.on.climbUuid,
    climbUuid: world.on.climbUuid,
    boardType: 'kilter',
  };
  const about = { type: 'vote_on_climb_video', entityType: 'climb_video', ...climb };
  const { groups, list } = await inbox();
  expect(groups).toHaveLength(2);
  expect(groups).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ...about, climbLayoutId: 1, entityId: first, actorCount: 2, isRead: false }),
      expect.objectContaining({ ...about, entityId: second, actorCount: 1, actors: [{ displayName: 'stranger' }] }),
    ]),
  );
  expect(list).toHaveLength(3);
  for (const notice of list) {
    expect(notice).toMatchObject(about);
  }

  // An app that has no words for it still sends the type back to say that it was read.
  const input = { type: 'vote_on_climb_video', entityType: 'climb_video', entityId: first };
  await socialNotificationMutations.markGroupNotificationsRead(null, input, as('owner'));
  await expect(inbox()).resolves.toMatchObject({ unread: 1 });
});

it.each(writers)('%s sends it live with the climb, once, and never as a push', async (_writer, send) => {
  const id = await world.addVideo();
  const { owner, stranger } = world.people;
  await db.insert(votes).values({ userId: stranger, entityType: 'climb_video', entityId: id, value: 1 });
  const live = vi.spyOn(pubsub, 'publishNotificationEvent');
  await send(liked(id, stranger));
  await send(liked(id, stranger));

  expect(live).toHaveBeenCalledTimes(1);
  expect(live).toHaveBeenCalledWith(owner, {
    notification: expect.objectContaining({
      type: 'vote_on_climb_video',
      entityType: 'climb_video',
      entityId: id,
      actorDisplayName: 'stranger',
      climbUuid: world.on.climbUuid,
      boardType: 'kilter',
      climbLayoutId: 1,
    }),
  });
  const [notice, ...more] = await rowsAbout(id);
  expect(more).toEqual([]);
  const { notificationDeliveries: pushes } = schema;
  await expect(db.select().from(pushes).where(eq(pushes.notificationUuid, notice.uuid))).resolves.toEqual([]);
});

it.each(writers)(
  '%s says nothing about an own like, across a block, or about a video that is gone',
  async (_w, send) => {
    const [id, detached] = [await world.addVideo(), await world.addVideo({ userId: null })];
    const { owner, stranger, follower } = world.people;
    await db.insert(schema.userBlocks).values({ blockerId: owner, blockedId: stranger });
    await send(liked(id, owner));
    await send(liked(id, stranger));
    await send(liked(detached, follower));
    await send(liked('nope', follower));
    await expect(rowsAbout(id)).resolves.toEqual([]);
    await expect(rowsAbout(detached)).resolves.toEqual([]);
  },
);

it.each(writers)('%s writes no second one for a like that comes back after an hour', async (_writer, send) => {
  const id = await world.addVideo();
  const { stranger } = world.people;
  const likeOfTheirs = { userId: stranger, entityType: 'climb_video' as const, entityId: id, value: 1 };
  await db.insert(votes).values(likeOfTheirs);
  await send(liked(id, stranger));
  const read = { createdAt: sql`NOW() - INTERVAL '61 minutes'`, readAt: sql`NOW()` };
  await db.update(notifications).set(read).where(eq(notifications.entityId, id));
  await db.delete(votes).where(eq(votes.entityId, id));
  await expect(inbox()).resolves.toEqual(nothing);

  await db.insert(votes).values(likeOfTheirs);
  await send(liked(id, stranger));
  await expect(rowsAbout(id)).resolves.toHaveLength(1);
  // It is back as it was: they read it already, so the bell stays quiet.
  await expect(inbox()).resolves.toMatchObject({ unread: 0, groups: [{ actorCount: 1, isRead: true }] });
});

it('goes when the like is taken back, and is there again when they like it again', async () => {
  const id = await world.addVideo();
  await likeAndTell(id, 'stranger');
  await likeAndTell(id, 'follower');
  await expect(inbox()).resolves.toMatchObject({ unread: 2, groups: [{ actorCount: 2 }] });
  await like(id, as('stranger'));
  await expect(inbox()).resolves.toMatchObject({
    unread: 1,
    list: [{ actorId: world.people.follower }],
    groups: [{ actorCount: 1, actors: [{ displayName: 'follower' }] }],
  });
  await like(id, as('follower'));
  await expect(inbox()).resolves.toEqual(nothing);

  await likeAndTell(id, 'stranger');
  await expect(inbox()).resolves.toMatchObject({ unread: 1, groups: [{ actorCount: 1 }] });
  await expect(rowsAbout(id)).resolves.toHaveLength(2);
});

it('leaves nothing about somebody who deleted their account or is blocked now', async () => {
  const id = await world.addVideo();
  await likeAndTell(id, 'stranger');
  await likeAndTell(id, 'follower');
  await db.insert(schema.userBlocks).values({ blockerId: world.people.owner, blockedId: world.people.follower });
  await expect(inbox()).resolves.toMatchObject({ unread: 1, list: [{ actorId: world.people.stranger }] });
  await db.delete(schema.users).where(eq(schema.users.id, world.people.stranger));
  await expect(inbox()).resolves.toEqual(nothing);
});

it('names a climber with a private account, like a like on a log does', async () => {
  const id = await world.addVideo();
  await db.insert(schema.userProfiles).values({ userId: world.people.stranger, isPrivate: true });
  await likeAndTell(id, 'stranger');
  await expect(inbox()).resolves.toMatchObject({ groups: [{ actors: [{ displayName: 'stranger' }] }] });
});

it('stays while a video is taken down, and goes with the video or the wall', async () => {
  const id = await world.addVideo({}, await world.addClimb(world.onWall));
  await world.letOnWall([world.people.owner]);
  await likeAndTell(id, 'insider');
  await db.update(videos).set({ hiddenAt: new Date(), hiddenReason: 'ABUSE' }).where(eq(videos.id, id));
  await expect(inbox()).resolves.toMatchObject({ unread: 1, groups: [{ boardType: 'spray' }] });

  const { owner } = world.people;
  const grant = and(eq(schema.resourceGrants.resourceId, world.wall), eq(schema.resourceGrants.userId, owner));
  await db.delete(schema.resourceGrants).where(grant);
  await expect(inbox()).resolves.toEqual(nothing);
  await world.letOnWall([owner]);
  await expect(inbox()).resolves.toMatchObject({ unread: 1 });
  await db.update(videos).set({ userId: null }).where(eq(videos.id, id));
  await expect(inbox()).resolves.toEqual(nothing);
});

it('keeps a comment on a video out of the feeds of its author’s followers', async () => {
  const { owner: author, follower } = world.people;
  const id = await world.addVideo();
  const comment = async (entityType: 'climb' | 'climb_video', entityId: string) => {
    const commentUuid = randomUUID();
    await db.insert(schema.comments).values({ uuid: commentUuid, userId: author, entityType, entityId, body: 'Nice' });
    const metadata = { commentUuid };
    const event = { type: 'comment.created', actorId: author, entityType, entityId, timestamp: Date.now(), metadata };
    await fanoutCommentFeedItems(event as SocialEvent);
    return commentUuid;
  };
  await comment('climb_video', id);
  const onClimb = await comment('climb', world.on.climbUuid);
  const feed = await db.select().from(schema.feedItems).where(eq(schema.feedItems.recipientId, follower));
  expect(feed.map(({ entityId }) => entityId)).toEqual([onClimb]);
});
