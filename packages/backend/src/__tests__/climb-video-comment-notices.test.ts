import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type * as GraphQLModule from 'graphql';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { GET_GROUPED_NOTIFICATIONS } from '@boardsesh/graphql/operations/notifications';
import type { ConnectionContext, SocialEvent } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { publishSocialEvent } from '../events';
import { schema as graphqlSchema } from '../graphql/index';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { socialNotificationMutations } from '../graphql/resolvers/social/notifications';
import { pubsub } from '../pubsub/index';
import { createBarrier } from './helpers/concurrency';
import { viewer } from './helpers/climb-video-world';
import {
  commentEvent,
  videoCommentNoticesWorld,
  type VideoCommentNoticesWorld,
} from './helpers/video-comment-notices-world';
import { writeComment } from './helpers/video-comments';

// The schema was built with the CJS copy of graphql, so run it with the same one.
const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;
const { comments, hostedBetaVideos: videos, notifications, userBlocks } = schema;

let world: VideoCommentNoticesWorld;
const as = (name: keyof VideoCommentNoticesWorld['people']) => viewer(world.people[name]);
const writers = [
  ['the worker', (event: SocialEvent) => world.work(event)],
  ['the backend itself, without Redis', publishSocialEvent],
] as const;

async function ask(source: string, ctx: ConnectionContext) {
  const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: ctx });
  expect(errors).toBeUndefined();
  return JSON.parse(JSON.stringify(data));
}

const fields =
  'type entityType entityId commentUuid parentCommentUuid commentBody climbName climbUuid boardType createdAt';
/** The whole inbox of this climber: the list, the groups and the number on the bell. */
async function inbox(ctx: ConnectionContext = as('owner')) {
  const answer = await ask(
    `{ unreadNotificationCount
      notifications { totalCount notifications { ${fields} actorId } }
      groupedNotifications { groups { ${fields} actorCount threadEntityType threadEntityId actors { displayName } } } }`,
    ctx,
  );
  return {
    unread: answer.unreadNotificationCount,
    list: answer.notifications.notifications,
    groups: answer.groupedNotifications.groups,
  };
}
const nothing = { unread: 0, list: [], groups: [] };

beforeEach(async () => {
  world = await videoCommentNoticesWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a comment on your video', () => {
  it('is in the inbox in one line for each video, with the newest comment and the climb', async () => {
    const { stranger, follower } = world.people;
    const [first, second] = [await world.addVideo(), await world.addVideo()];
    await world.say(first, stranger, 'Nice');
    await world.say(second, stranger, 'Other one');
    const newest = await world.say(first, follower, 'Heel first');

    const { unread, list, groups } = await inbox();
    expect(unread).toBe(3);
    expect(list).toHaveLength(3);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      type: 'comment_on_climb_video',
      entityType: 'climb_video',
      entityId: first,
      commentUuid: newest.uuid,
      parentCommentUuid: null,
      commentBody: 'Heel first',
      climbName: 'Climb ' + world.on.climbUuid,
      climbUuid: world.on.climbUuid,
      boardType: 'kilter',
      actorCount: 2,
      threadEntityType: 'climb_video',
      threadEntityId: first,
    });
    expect(groups[1]).toMatchObject({ entityId: second, actorCount: 1, actors: [{ displayName: 'stranger' }] });
  });

  it.each(writers)('%s sends it live once, however often the event comes', async (_writer, send) => {
    const id = await world.addVideo();
    const written = await writeComment(id, world.people.stranger, 'x'.repeat(150));
    const live = vi.spyOn(pubsub, 'publishNotificationEvent');
    await Promise.all(Array.from({ length: 4 }, () => send(commentEvent(written))));
    await send(commentEvent(written));

    expect(await world.rowsFor(world.people.owner)).toHaveLength(1);
    expect(live).toHaveBeenCalledTimes(1);
    expect(live).toHaveBeenCalledWith(world.people.owner, {
      notification: expect.objectContaining({
        type: 'comment_on_climb_video',
        entityType: 'climb_video',
        entityId: id,
        commentUuid: written.uuid,
        commentBody: 'x'.repeat(100) + '...',
        actorDisplayName: 'stranger',
        climbUuid: world.on.climbUuid,
      }),
    });
  });

  it.each(writers)('%s sends one notice for one comment, also for a reply', async (_writer, send) => {
    const { owner, stranger, follower } = world.people;
    const id = await world.addVideo();
    const typesOf = async (userId: string) => (await world.rowsFor(userId)).map(({ type }) => type);

    // Between two others: the climber who posted it hears of a comment, the one who is answered of a reply.
    const first = await writeComment(id, stranger);
    const reply = await writeComment(id, follower, 'Me too', first.id);
    await send(commentEvent(reply, first.uuid));
    await expect(typesOf(owner)).resolves.toEqual(['comment_on_climb_video']);
    await expect(typesOf(stranger)).resolves.toEqual(['comment_reply']);
    const [told] = (await inbox(viewer(stranger))).list;
    expect(told).toMatchObject({ commentUuid: reply.uuid, parentCommentUuid: first.uuid });

    // To their own comment: only the reply.
    const own = await writeComment(id, owner);
    const answer = await writeComment(id, stranger, 'Thanks', own.id);
    await send(commentEvent(answer, own.uuid));
    await expect(typesOf(owner)).resolves.toEqual(['comment_on_climb_video', 'comment_reply']);

    // Their own words, on their own video or under their own comment.
    await send(commentEvent(own));
    await send(commentEvent(await writeComment(id, owner, 'And', own.id), own.uuid));
    await expect(world.rowsFor(owner)).resolves.toHaveLength(2);
  });

  it('is there for an app that does not know the type, and can be marked as read', async () => {
    const id = await world.addVideo();
    await world.say(id, world.people.stranger);
    // What the apps in the stores ask for.
    const { groupedNotifications } = await ask(GET_GROUPED_NOTIFICATIONS as unknown as string, as('owner'));
    expect(groupedNotifications.groups).toMatchObject([
      { type: 'comment_on_climb_video', climbUuid: world.on.climbUuid, boardType: 'kilter', climbLayoutId: 1 },
    ]);
    const input = { type: 'comment_on_climb_video', entityType: 'climb_video', entityId: id };
    await socialNotificationMutations.markGroupNotificationsRead(null, input, as('owner'));
    await expect(inbox()).resolves.toMatchObject({ unread: 0, groups: [{ entityId: id }] });
  });
});

describe('who gets none', () => {
  type Case = (id: string) => Promise<unknown>;
  const blocks =
    (blocker: 'stranger' | 'owner', blocked: 'stranger' | 'owner'): Case =>
    () =>
      db.insert(userBlocks).values({ blockerId: world.people[blocker], blockedId: world.people[blocked] });
  const change =
    (values: Partial<typeof videos.$inferInsert>): Case =>
    (id) =>
      db.update(videos).set(values).where(eq(videos.id, id));
  const commentsWhere = (id: string) => and(eq(comments.entityId, id), eq(comments.userId, world.people.stranger));
  const flagsOnly =
    (flags: string): Case =>
    async () =>
      vi.stubEnv('FEATURE_FLAG_OVERRIDES', flags);

  const gone: [string, Case][] = [
    ['they block its writer', blocks('owner', 'stranger')],
    ['its writer blocks them', blocks('stranger', 'owner')],
    ['the video is hidden', change({ hiddenAt: new Date(), hiddenReason: 'ABUSE' })],
    ['the video belongs to nobody', change({ userId: null })],
    ['the comment is deleted', (id) => db.update(comments).set({ deletedAt: new Date() }).where(commentsWhere(id))],
    ['the comment is removed', (id) => db.delete(comments).where(commentsWhere(id))],
    [
      'its writer deleted their account',
      () => db.delete(schema.users).where(eq(schema.users.id, world.people.stranger)),
    ],
  ];

  it.each(gone)('says nothing when %s', async (_when, happens) => {
    const id = await world.addVideo();
    const written = await writeComment(id, world.people.stranger);
    await happens(id);
    await world.work(commentEvent(written));
    await expect(db.select().from(notifications).where(eq(notifications.entityId, id))).resolves.toEqual([]);
  });

  it.each(gone)('takes away what they heard before when %s', async (_when, happens) => {
    const id = await world.addVideo();
    await world.say(id, world.people.stranger);
    await expect(inbox()).resolves.toMatchObject({ unread: 1 });
    await happens(id);
    await expect(inbox()).resolves.toEqual(nothing);
  });

  it('says nothing about a private wall to somebody who may not open it any more', async () => {
    const id = await world.addVideo({}, await world.addClimb(world.onWall));
    await world.letOnWall([world.people.owner]);
    await world.say(id, world.people.insider);
    await expect(inbox()).resolves.toMatchObject({ unread: 1, groups: [{ boardType: 'spray' }] });
    const grant = and(
      eq(schema.resourceGrants.resourceId, world.wall),
      eq(schema.resourceGrants.userId, world.people.owner),
    );
    await db.delete(schema.resourceGrants).where(grant);
    await expect(inbox()).resolves.toEqual(nothing);
    await world.say(id, world.people.insider);
    await expect(world.rowsFor(world.people.owner)).resolves.toHaveLength(1);
  });

  it('says nothing to a writer who may not watch the video any more', async () => {
    const [heard, late] = [await world.addVideo(), await world.addVideo()];
    const { stranger: writer, follower } = world.people;
    const [first, second] = [await writeComment(heard, writer), await writeComment(late, writer)];
    await world.say(heard, follower, 'Me too', first);
    await expect(inbox(as('stranger'))).resolves.toMatchObject({ unread: 1 });
    await db.insert(userBlocks).values({ blockerId: world.people.owner, blockedId: writer });
    await expect(inbox(as('stranger'))).resolves.toEqual(nothing);
    await world.say(late, follower, 'Me too', second);
    await expect(world.rowsFor(writer)).resolves.toHaveLength(1);
  });

  it('says nothing about a reply whose comment is gone, because the thread has no place for it', async () => {
    const id = await world.addVideo();
    const first = await writeComment(id, world.people.stranger);
    await world.say(id, world.people.follower, 'Me too', first);
    await expect(inbox()).resolves.toMatchObject({ unread: 1 });
    await db.delete(schema.users).where(eq(schema.users.id, world.people.stranger));
    await expect(inbox()).resolves.toEqual(nothing);
  });

  it.each([
    ['comments are switched off', 'climb-video-posting,climb-video-watching'],
    ['watching is switched off', 'climb-video-posting,climb-video-comments'],
  ])('says nothing while %s, and keeps the words of what they heard before', async (_when, flags) => {
    const id = await world.addVideo();
    const first = await world.say(id, world.people.stranger, 'Secret beta');
    await flagsOnly(flags)(id);
    await world.say(id, world.people.follower, 'More');
    await world.say(id, world.people.follower, 'Reply', first);
    await expect(world.rowsFor(world.people.owner)).resolves.toHaveLength(1);
    await expect(world.rowsFor(world.people.stranger)).resolves.toEqual([]);
    const { list, groups } = await inbox();
    expect([list[0].commentBody, groups[0].commentBody]).toEqual([null, null]);
  });

  it('says nothing about a comment that belongs to another video or another climber', async () => {
    const [id, other] = [await world.addVideo(), await world.addVideo()];
    const written = await writeComment(id, world.people.stranger);
    await world.work({ ...commentEvent(written), entityId: other });
    await world.work({ ...commentEvent(written), entityId: 'nope' });
    await world.work({ ...commentEvent(written), actorId: world.people.follower });
    await world.work({ ...commentEvent(written), metadata: { commentUuid: randomUUID() } });
    await expect(world.rowsFor(world.people.owner)).resolves.toEqual([]);
  });

  it('waits for a removal that is on its way, and then writes nothing', async () => {
    const id = await world.addVideo();
    const written = await writeComment(id, world.people.stranger);
    const [removed, committed] = [createBarrier(), createBarrier()];
    const removal = db.transaction(async (tx) => {
      await tx.delete(comments).where(eq(comments.uuid, written.uuid));
      removed.release();
      await committed.promise;
    });
    await removed.promise;
    const telling = world.work(commentEvent(written));
    await new Promise((resolve) => setTimeout(resolve, 150));
    committed.release();
    await Promise.all([removal, telling]);
    await expect(world.rowsFor(world.people.owner)).resolves.toEqual([]);
  });
});

it('does not name a climb that they may not open, but still says which video', async () => {
  const on = await world.addClimb();
  const id = await world.addVideo({}, on);
  await world.say(id, world.people.stranger);
  await db.update(schema.boardClimbs).set({ isDraft: true }).where(eq(schema.boardClimbs.uuid, on.climbUuid));
  for (const notice of (await inbox()).groups) {
    expect(notice).toMatchObject({ entityId: id, climbName: null });
  }
});

describe('the settings', () => {
  const source = '{ climbVideoNotificationSettings { likes comments commentPushes } }';
  const read = async (ctx: ConnectionContext) => (await ask(source, ctx)).climbVideoNotificationSettings;
  const change = (input: unknown, ctx: ConnectionContext) =>
    climbVideoMutations.setClimbVideoNotificationSettings(null, { input }, ctx);
  const all = { likes: true, comments: true, commentPushes: true };

  it('are all on until somebody switches one off, each by itself and only for them', async () => {
    await expect(read(as('owner'))).resolves.toEqual(all);
    await expect(change({}, as('owner'))).resolves.toEqual(all);
    await expect(change({ likes: false }, as('owner'))).resolves.toEqual({ ...all, likes: false });
    // Two phones at once.
    await Promise.all([change({ comments: false }, as('owner')), change({ commentPushes: false }, as('owner'))]);
    await expect(change({ likes: true, comments: null }, as('owner'))).resolves.toEqual({
      likes: true,
      comments: false,
      commentPushes: false,
    });
    await expect(read(as('stranger'))).resolves.toEqual(all);
    await expect(change({ likes: 'no' }, as('owner'))).rejects.toThrow();
    await expect(change({ likes: false }, { connectionId: 'x', isAuthenticated: false })).rejects.toThrow(
      'Authentication required',
    );
  });

  it('can be read and changed while videos are switched off', async () => {
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(change({ comments: false }, as('owner'))).resolves.toEqual({ ...all, comments: false });
    await expect(read(as('owner'))).resolves.toEqual({ ...all, comments: false });
  });

  it.each(writers)('%s keeps to them, and leaves what is there', async (_writer, send) => {
    const { owner, stranger, follower } = world.people;
    const id = await world.addVideo();
    const liked = (actorId: string): SocialEvent => ({
      type: 'vote.cast',
      actorId,
      entityType: 'climb_video',
      entityId: id,
      timestamp: Date.now(),
      metadata: { value: '1' },
    });
    const own = await writeComment(id, owner);
    await send(commentEvent(await writeComment(id, stranger)));
    await change({ comments: false }, as('owner'));
    await send(commentEvent(await writeComment(id, stranger)));
    await send(commentEvent(await writeComment(id, follower, 'Yes', own.id), own.uuid));
    await expect(world.rowsFor(owner)).resolves.toHaveLength(1);
    await send(liked(stranger));
    await expect(world.rowsFor(owner)).resolves.toHaveLength(2);
    await change({ likes: false, comments: true }, as('owner'));
    await send(liked(follower));
    await expect(world.rowsFor(owner)).resolves.toHaveLength(2);
    await send(commentEvent(await writeComment(id, follower)));
    await expect(world.rowsFor(owner)).resolves.toHaveLength(3);
  });
});
