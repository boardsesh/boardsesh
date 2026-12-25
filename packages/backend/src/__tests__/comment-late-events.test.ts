import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { SocialEvent } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import type { EventBroker } from '../events/event-broker';
import { publishSocialEvent } from '../events';
import { NotificationWorker } from '../events/notification-worker';
import { activityFeedQueries } from '../graphql/resolvers/social/activity-feed';
import { socialCommentMutations } from '../graphql/resolvers/social/comments';
import { socialNotificationQueries } from '../graphql/resolvers/social/notifications';
import { pubsub } from '../pubsub/index';
import { viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';

const { comments, feedItems, notifications, userFollows } = schema;
const words = 'Take this back';

let world: ClimbVideoReviewWorld;
/** Hands an event to the worker, the way it goes in production. */
let work: (event: SocialEvent) => Promise<void>;

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  const { stranger, follower } = world.people;
  await db.insert(userFollows).values({ followerId: follower, followingId: stranger }).onConflictDoNothing();
  const broker = { startConsumer: (consume: typeof work) => void (work = consume) };
  new NotificationWorker(broker as unknown as EventBroker).start();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** A comment on the climb that nobody has heard of yet, and the event that tells them. */
async function writeOnClimb({ withReply = true } = {}) {
  const { stranger, setter } = world.people;
  const on = { entityType: 'climb' as const, entityId: world.on.climbUuid };
  const [row] = await db
    .insert(comments)
    .values({ ...on, uuid: randomUUID(), userId: stranger, body: words })
    .returning();
  if (withReply) {
    await db
      .insert(comments)
      .values({ ...on, uuid: randomUUID(), userId: setter, body: 'Ok', parentCommentId: row.id });
  }
  const event: SocialEvent = {
    ...on,
    type: 'comment.created',
    actorId: stranger,
    timestamp: Date.now(),
    metadata: { commentUuid: row.uuid },
  };
  return { row, event };
}
const takeBack = (commentUuid: string) =>
  socialCommentMutations.deleteComment(null, { commentUuid }, viewer(world.people.stranger));

const inbox = async () => {
  const setter = viewer(world.people.setter);
  const one = await socialNotificationQueries.notifications(null, {}, setter);
  const grouped = await socialNotificationQueries.groupedNotifications(null, {}, setter);
  return [one.notifications, grouped.groups].map((list) => list.map(({ type, commentBody }) => [type, commentBody]));
};
const feed = async () => {
  const { items } = await activityFeedQueries.activityFeed(null, { input: {} }, viewer(world.people.follower));
  return items.map(({ type, commentBody }) => [type, commentBody]);
};
const noticesInTable = () => db.select().from(notifications).where(eq(notifications.recipientId, world.people.setter));
const feedRows = (commentUuid: string) => db.select().from(feedItems).where(eq(feedItems.entityId, commentUuid));

describe.each([
  ['the worker', (event: SocialEvent) => work(event)],
  ['the backend itself, without Redis', publishSocialEvent],
] as const)('an event about a comment that %s hears of late', (_writer, send) => {
  it('reaches the owner of the item and the followers while the comment is there', async () => {
    const { row, event } = await writeOnClimb();
    await send(event);
    await expect(inbox()).resolves.toEqual([[['comment_on_climb', words]], [['comment_on_climb', words]]]);
    await expect(feed()).resolves.toEqual([['comment', words]]);
    await expect(feedRows(row.uuid)).resolves.toHaveLength(1);
  });

  it.each([
    ['its place in the thread is left', true],
    ['nothing is left of it', false],
  ])('writes nothing after it was deleted and %s', async (_what, withReply) => {
    const { row, event } = await writeOnClimb({ withReply });
    const live = vi.spyOn(pubsub, 'publishNotificationEvent');
    await takeBack(row.uuid);
    await send(event);
    await expect(noticesInTable()).resolves.toEqual([]);
    await expect(feedRows(row.uuid)).resolves.toEqual([]);
    expect(live).not.toHaveBeenCalled();
  });

  it('brings nothing back when it runs again after the comment was deleted', async () => {
    const { row, event } = await writeOnClimb();
    await send(event);
    await takeBack(row.uuid);
    await send(event);
    await expect(noticesInTable()).resolves.toEqual([]);
    await expect(feedRows(row.uuid)).resolves.toEqual([]);
  });
});

it('shows no words of a comment that was deleted before deleting took them away', async () => {
  const { row, event } = await writeOnClimb();
  await work(event);
  // As deleting did it then: the notice and the row in the feed stay.
  await db.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, row.id));
  await expect(noticesInTable()).resolves.toHaveLength(1);
  await expect(feedRows(row.uuid)).resolves.toMatchObject([{ metadata: { commentBody: words } }]);
  await expect(inbox()).resolves.toEqual([[['comment_on_climb', undefined]], [['comment_on_climb', undefined]]]);
  await expect(feed()).resolves.toEqual([]);
});
