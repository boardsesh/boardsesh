/**
 * Blocking (#9075, docs/product/blocking.md): comments, replies, votes and
 * notifications. Real Postgres, and every answer read whole: see
 * helpers/block-world.ts. The worker runs on the events production sends it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import type { CommentEvent, SocialEvent } from '@boardsesh/shared-schema';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { publishSocialEvent } from '../events';
import type { EventBroker } from '../events/event-broker';
import { NotificationWorker } from '../events/notification-worker';
import { socialCommentSubscriptions } from '../graphql/resolvers/social/comment-subscriptions';
import { pubsub } from '../pubsub/index';
import {
  ANNA,
  BEN,
  CARA,
  CLIMBERS,
  ask,
  block,
  clearBlocks,
  expectHiddenBetween,
  follow,
  mentions,
  other,
  runField,
  seedClimbers,
  viewer,
} from './helpers/block-world';

const LAYOUT_ID = 90_752;
const CLIMB = 'blocks-talked-about-climb';
const PAIR = [ANNA, BEN];
const climbBy = (userId: string) => (userId === ANNA ? 'blocks-climb-one' : 'blocks-climb-two');
const tickOf = (userId: string) => `${userId}-tick`;
const commentUuids = new Map(PAIR.map((userId) => [userId, randomUUID()]));
const commentOf = (userId: string) => commentUuids.get(userId)!;
/** A thread Cara started, that Anna and Ben both answered. */
const THREAD = randomUUID();

beforeAll(async () => {
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  await seedClimbers();
  const climb = (uuid: string, userId: string | null) => ({
    uuid,
    userId,
    boardType: 'kilter',
    layoutId: LAYOUT_ID,
    name: 'Talked about',
    setterUsername: 'house setter',
    frames: 'p1r12',
    framesCount: 1,
    isDraft: false,
    isListed: true,
  });
  await db
    .insert(schema.boardClimbs)
    .values([climb(CLIMB, null), climb(climbBy(ANNA), ANNA), climb(climbBy(BEN), BEN)]);
  await db.insert(schema.boardseshTicks).values(
    CLIMBERS.map((userId) => ({
      uuid: tickOf(userId),
      userId,
      climbUuid: CLIMB,
      boardType: 'kilter',
      angle: 40,
      status: 'send' as const,
      climbedAt: '2026-12-01T10:00:00Z',
    })),
  );
  const onClimb = { entityType: 'climb' as const, entityId: CLIMB };
  const [thread] = await db
    .insert(schema.comments)
    .values({ ...onClimb, uuid: THREAD, userId: CARA, body: 'Heel or toe?' })
    .returning({ id: schema.comments.id });
  for (const userId of PAIR) {
    await db.insert(schema.comments).values([
      { ...onClimb, uuid: commentOf(userId), userId, body: `${userId} says heel` },
      { ...onClimb, uuid: `${userId}-reply`, userId, body: `${userId} says toe`, parentCommentId: thread.id },
    ]);
  }
});
beforeEach(async () => {
  await clearBlocks();
  await db.delete(schema.notifications);
});
afterAll(() => vi.unstubAllEnvs());

const comments = (viewerId: string | null, parent?: string) =>
  ask('comments', viewerId, {
    args: `input: { entityType: climb, entityId: "${CLIMB}"${parent ? `, parentCommentUuid: "${parent}"` : ''} }`,
  });

describe('comments', () => {
  it('leave each out of the other’s threads, replies included', async () => {
    await expectHiddenBetween((viewerId) => comments(viewerId));
    await expectHiddenBetween((viewerId) => comments(viewerId, THREAD));
    await expectHiddenBetween((viewerId) => ask('globalCommentFeed', viewerId, { args: 'input: { limit: 50 }' }));
  });

  it('leave them out of the counts too, so a number gives nothing away', async () => {
    const counts = async (viewerId: string | null) => {
      const { totalCount, comments: rows } = (await comments(viewerId)) as {
        totalCount: number;
        comments: { uuid: string; replyCount: number }[];
      };
      return { totalCount, replies: rows.find((row) => row.uuid === THREAD)?.replyCount };
    };
    expect(await counts(ANNA)).toEqual({ totalCount: 3, replies: 2 });
    await block();
    expect(await counts(ANNA)).toEqual({ totalCount: 2, replies: 1 });
    expect(await counts(BEN)).toEqual({ totalCount: 2, replies: 1 });
    expect(await counts(null)).toEqual({ totalCount: 3, replies: 2 });
  });

  it('do not arrive live across a block', async () => {
    await block();
    const updates = socialCommentSubscriptions.commentUpdates.subscribe(
      undefined,
      { entityType: 'climb', entityId: CLIMB },
      viewer(BEN),
    );
    // Repeated, because the subscription starts listening at a moment of its own.
    // Anna's always goes first, so a leak would be the first thing to arrive.
    const publishing = setInterval(() => {
      for (const uuid of [commentOf(ANNA), THREAD]) {
        pubsub.publishCommentEvent(`climb:${CLIMB}`, { __typename: 'CommentAdded', comment: { uuid } } as CommentEvent);
      }
    }, 20);
    try {
      const { value } = await updates.next();
      expect(value).toMatchObject({ commentUpdates: { comment: { uuid: THREAD } } });
    } finally {
      clearInterval(publishing);
      await updates.return(undefined);
    }
  });
});

describe('answering somebody', () => {
  const addComment = (viewerId: string, input: string) =>
    runField('mutation', 'addComment', viewerId, { args: `input: { ${input}, body: "Nice" }`, depth: 1 });
  const messages = ({ errors }: { errors: readonly { message: string }[] }) => errors.map((error) => error.message);

  it('is refused under their comment as it is under a comment that is not there', async () => {
    await block();
    for (const viewerId of PAIR) {
      const under = (parent: string) =>
        addComment(viewerId, `entityType: climb, entityId: "${CLIMB}", parentCommentUuid: "${parent}"`);
      expect(messages(await under(commentOf(other(viewerId))))).toEqual(['Parent comment not found']);
      expect(messages(await under(randomUUID()))).toEqual(['Parent comment not found']);
    }
  });

  it('is refused on their log as it is on a private one', async () => {
    await db.insert(schema.contentPrivacy).values({
      entityType: 'tick',
      entityId: tickOf(CARA),
      ownerId: CARA,
      audience: 'only_me',
    });
    await block();
    for (const viewerId of PAIR) {
      const on = (tickUuid: string) => addComment(viewerId, `entityType: tick, entityId: "${tickUuid}"`);
      const voteOn = (tickUuid: string) =>
        runField('mutation', 'vote', viewerId, {
          args: `input: { entityType: tick, entityId: "${tickUuid}", value: 1 }`,
        });
      for (const act of [on, voteOn]) {
        expect(messages(await act(tickOf(other(viewerId))))).toEqual(['Content not available']);
        expect(messages(await act(tickOf(CARA)))).toEqual(['Content not available']);
      }
    }
    expect(await db.select().from(schema.votes)).toEqual([]);
  });

  it('is open to people in no block, and reaches who it is for', async () => {
    await block();
    expect(messages(await addComment(CARA, `entityType: tick, entityId: "${tickOf(ANNA)}"`))).toEqual([]);
    await vi.waitFor(async () => expect(await ask('unreadNotificationCount', ANNA)).toBe(1));
  });
});

/** One notification of each kind a person can cause, from `actorId` to `recipientId`. */
async function notificationsFrom(actorId: string, recipientId: string): Promise<void> {
  const [reply] = await db
    .select({ id: schema.comments.id })
    .from(schema.comments)
    .where(eq(schema.comments.uuid, commentOf(actorId)));
  await db.insert(schema.notifications).values(
    [
      { type: 'new_follower' as const, entityId: actorId },
      { type: 'vote_on_tick' as const, entityType: 'tick' as const, entityId: tickOf(recipientId) },
      { type: 'comment_reply' as const, entityType: 'climb' as const, entityId: CLIMB, commentId: reply.id },
      {
        type: 'comment_on_climb' as const,
        entityType: 'climb' as const,
        entityId: climbBy(recipientId),
        commentId: reply.id,
      },
      { type: 'new_climb' as const, entityType: 'climb' as const, entityId: climbBy(actorId) },
    ].map((notification) => ({ ...notification, uuid: randomUUID(), actorId, recipientId })),
  );
}

describe('the inbox', () => {
  it('holds nothing from the other, and does not count it as unread', async () => {
    for (const recipientId of CLIMBERS) {
      for (const actorId of PAIR.filter((userId) => userId !== recipientId)) {
        await notificationsFrom(actorId, recipientId);
      }
    }
    for (const field of ['notifications', 'groupedNotifications']) {
      await expectHiddenBetween((viewerId) => ask(field, viewerId, { args: 'limit: 50' }), { signedOut: false });
    }
    for (const viewerId of PAIR) {
      expect(await ask('unreadNotificationCount', viewerId)).toBe(0);
      expect(await ask('notifications', viewerId)).toMatchObject({ totalCount: 0, unreadCount: 0 });
      expect(await ask('groupedNotifications', viewerId)).toMatchObject({ groups: [], unreadCount: 0 });
    }
    expect(await ask('unreadNotificationCount', CARA)).toBeGreaterThan(0);
    await expectHiddenBetween(
      (viewerId) =>
        ask('notificationActors', viewerId, {
          args: `input: { type: vote_on_tick, entityType: tick, entityId: "${tickOf(viewerId!)}" }`,
        }),
      { signedOut: false },
    );
  });
});

describe('marking one item’s notifications read', () => {
  it('neither counts nor touches one the block hides', async () => {
    for (const viewerId of PAIR) {
      await notificationsFrom(other(viewerId), viewerId);
    }
    const unread = (viewerId: string) => ask('unreadNotificationCount', viewerId);
    const before = new Map(await Promise.all(PAIR.map(async (userId) => [userId, await unread(userId)] as const)));
    const markVotesRead = (viewerId: string) =>
      runField('mutation', 'markGroupNotificationsRead', viewerId, {
        args: `type: vote_on_tick, entityType: tick, entityId: "${tickOf(viewerId)}"`,
      });
    await block();
    for (const viewerId of PAIR) {
      expect(await markVotesRead(viewerId)).toEqual({ answer: 0, errors: [] });
    }
    // Still unread once the block is lifted, and then the same call finds it.
    await clearBlocks();
    for (const viewerId of PAIR) {
      expect(await unread(viewerId)).toBe(before.get(viewerId));
      expect(await markVotesRead(viewerId)).toEqual({ answer: 1, errors: [] });
    }
  });
});

/** Drive the worker the way production does: `start()` hands its handler to the broker. */
function workerHandler(): (event: SocialEvent) => Promise<void> {
  let handler: ((event: SocialEvent) => Promise<void>) | undefined;
  new NotificationWorker({
    startConsumer: (consume: typeof handler) => {
      handler = consume;
    },
  } as unknown as EventBroker).start();
  return handler!;
}

/** What `actorId` does that would tell `recipientId`, as the events the mutations publish. */
function eventsFrom(actorId: string, recipientId: string): SocialEvent[] {
  const event = (fields: Pick<SocialEvent, 'type' | 'entityType' | 'entityId' | 'metadata'>): SocialEvent => ({
    actorId,
    timestamp: Date.now(),
    ...fields,
  });
  return [
    event({
      type: 'follow.created',
      entityType: 'user' as never,
      entityId: actorId,
      metadata: { followedUserId: recipientId },
    }),
    event({ type: 'vote.cast', entityType: 'tick', entityId: tickOf(recipientId), metadata: { value: '1' } }),
    event({
      type: 'comment.created',
      entityType: 'climb',
      entityId: climbBy(recipientId),
      metadata: { commentUuid: `${actorId}-on-their-climb` },
    }),
    event({
      type: 'comment.reply',
      entityType: 'climb',
      entityId: CLIMB,
      metadata: { commentUuid: `${actorId}-reply-to-them`, parentCommentId: commentOf(recipientId) },
    }),
    event({
      type: 'climb.created',
      entityType: 'climb',
      entityId: climbBy(actorId),
      metadata: { boardType: 'kilter', layoutId: String(LAYOUT_ID), climbName: 'Talked about' },
    }),
  ];
}

describe('new notifications', () => {
  beforeAll(async () => {
    for (const [actorId, recipientId] of [PAIR, [...PAIR].reverse()]) {
      const [parent] = await db
        .select({ id: schema.comments.id })
        .from(schema.comments)
        .where(eq(schema.comments.uuid, commentOf(recipientId)));
      await db.insert(schema.comments).values([
        {
          uuid: `${actorId}-on-their-climb`,
          userId: actorId,
          entityType: 'climb',
          entityId: climbBy(recipientId),
          body: 'Good line',
        },
        {
          uuid: `${actorId}-reply-to-them`,
          userId: actorId,
          entityType: 'climb',
          entityId: CLIMB,
          parentCommentId: parent.id,
          body: 'Agreed',
        },
      ]);
      // Still there on purpose: the worker must not lean on the follow being gone.
      await follow(recipientId, actorId);
    }
  });

  it.each([
    ['the worker', () => workerHandler()],
    ['the inline writer', () => publishSocialEvent],
  ])('are neither written nor pushed by %s across a block', async (_label, deliverer) => {
    const pushed = vi.spyOn(pubsub, 'publishNotificationEvent');
    const deliverAll = async () => {
      const deliver = deliverer();
      for (const [actorId, recipientId] of [PAIR, [...PAIR].reverse()]) {
        for (const event of eventsFrom(actorId, recipientId)) {
          await deliver(event);
        }
      }
      return db.select({ type: schema.notifications.type }).from(schema.notifications);
    };
    try {
      const open = await deliverAll();
      expect([...new Set(open.map((row) => row.type))].sort()).toEqual([
        'comment_on_climb',
        'comment_reply',
        'new_climb',
        'new_follower',
        'vote_on_tick',
      ]);
      expect(pushed).toHaveBeenCalled();
      await db.delete(schema.notifications);
      pushed.mockClear();

      await block();
      expect(await deliverAll()).toEqual([]);
      expect(pushed).not.toHaveBeenCalled();
    } finally {
      pushed.mockRestore();
    }
  });
});

describe('after an unblock', () => {
  it('what was hidden can be read again', async () => {
    await block();
    expect(mentions(await comments(BEN), ANNA)).toBe(false);
    await clearBlocks();
    expect(mentions(await comments(BEN), ANNA)).toBe(true);
  });
});
