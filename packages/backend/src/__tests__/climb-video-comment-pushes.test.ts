import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';
import type { SocialEvent } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../db/after-commit';
import { db } from '../db/client';
import { publishSocialEvent } from '../events';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { COMMENT_PUSHES_PER_DAY, lockCommentPushes } from '../services/hosted-beta/comment-push';
import { startJobQueue, stopJobQueue } from '../services/job-queue';
import { deliverSprayNotification } from '../services/spray-detection-notifications';
import { logger } from '../utils/logger';
import { viewer } from './helpers/climb-video-world';
import { untilWaiting } from './helpers/climber-report-world';
import {
  commentEvent,
  startPushQueue,
  videoCommentNoticesWorld,
  type VideoCommentNoticesWorld,
} from './helpers/video-comment-notices-world';
import { writeComment } from './helpers/video-comments';

const { climbVideoCommentPushes: pushes, comments, hostedBetaVideos: videos, notificationDeliveries } = schema;
const { notifications } = schema;

let world: VideoCommentNoticesWorld;
let owner: string;
let stranger: string;
let follower: string;

beforeAll(startPushQueue);
afterAll(stopJobQueue);
beforeEach(async () => {
  world = await videoCommentNoticesWorld();
  ({ owner, stranger, follower } = world.people);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const spent = () => db.select().from(pushes).where(eq(pushes.recipientId, owner));

describe('what it says', () => {
  it('names the climb and the writer, says which comment, and never what they wrote', async () => {
    const secret = 'Match the sloper';
    const written = [vi.spyOn(logger, 'info'), vi.spyOn(logger, 'warn'), vi.spyOn(logger, 'error')];
    const tokens = [await world.addPhone(owner), await world.addPhone(owner)];
    const id = await world.addVideo();
    const comment = await world.say(id, stranger, secret);
    const got = await world.deliver(owner);

    const [notice] = await world.rowsFor(owner);
    expect(got.map(({ to }) => to).sort()).toEqual(tokens.sort());
    for (const push of got) {
      expect(push).toMatchObject({
        title: 'Climb ' + world.on.climbUuid,
        body: 'stranger commented on your video',
        data: {
          type: 'comment_on_climb_video',
          notificationUuid: notice.uuid,
          videoId: id,
          commentUuid: comment.uuid,
          parentCommentUuid: null,
        },
      });
    }
    // One of the five, on however many phones.
    await expect(spent()).resolves.toHaveLength(1);
    const logged = written.flatMap((spy) => spy.mock.calls);
    expect(JSON.stringify([got, logged])).not.toContain(secret);
  });

  it('tells the writer of a comment who replied', async () => {
    await world.addPhone(stranger);
    const id = await world.addVideo();
    const first = await writeComment(id, stranger);
    const reply = await world.say(id, follower, 'Try left', first);
    await expect(world.deliver(stranger)).resolves.toMatchObject([
      {
        body: 'follower replied to you',
        data: { type: 'comment_reply', videoId: id, commentUuid: reply.uuid, parentCommentUuid: first.uuid },
      },
    ]);
  });

  it('counts what came since the last one and is still there and unread', async () => {
    await world.addPhone(owner);
    const [id, other] = [await world.addVideo(), await world.addVideo()];
    await world.say(id, stranger);
    await expect(world.deliver(owner)).resolves.toHaveLength(1);
    await world.say(id, stranger, 'Two');
    const removed = await world.say(id, stranger, 'Three');
    await world.say(id, follower, 'Four');
    await expect(world.deliver(owner)).resolves.toEqual([]);
    await db.delete(comments).where(eq(comments.uuid, removed.uuid));
    await world.say(id, follower, 'Seen');
    const seen = (await world.rowsFor(owner)).at(-1)!;
    await db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, seen.id));
    await world.letPass(owner, 61);
    await world.say(other, stranger);
    await world.say(id, follower, 'Five');
    const bodies = (await world.deliver(owner)).map(({ body }) => body);
    expect(bodies).toEqual(['stranger commented on your video', '3 new comments on your video']);
  });

  it('leaves out the name of a climb that they may not open', async () => {
    await world.addPhone(owner);
    const on = await world.addClimb();
    const id = await world.addVideo({}, on);
    await world.say(id, stranger);
    await db.update(schema.boardClimbs).set({ isDraft: true }).where(eq(schema.boardClimbs.uuid, on.climbUuid));
    const sent = await world.deliver(owner);
    expect(JSON.stringify(sent)).not.toContain('Climb ' + on.climbUuid);
  });

  it.each(SUPPORTED_LOCALES)('is worded in %s', async (locale) => {
    await db.update(schema.users).set({ name: "Kim $' $& $`" }).where(eq(schema.users.id, stranger));
    await world.addPhone(owner, locale);
    await world.addPhone(stranger, locale);
    const id = await world.addVideo();
    const first = await world.say(id, stranger);
    await world.say(id, owner, 'Thanks', first);
    const [one] = await world.deliver(owner);
    const [reply] = await world.deliver(stranger);
    await world.say(id, stranger);
    await world.letPass(owner, 61);
    await world.say(id, stranger);
    const [several] = await world.deliver(owner);
    expect(several.body).toContain('2');
    expect(one.body).toContain("Kim $' $& $`");
    expect(reply.body).toContain('owner');
    for (const { title, body } of [one, reply, several]) {
      expect(title).toBeTruthy();
      expect(body).not.toContain('{{');
    }
  });
});

describe('the limits', () => {
  it('is one for each video in an hour, for both kinds together', async () => {
    await world.addPhone(owner);
    const [id, other] = [await world.addVideo(), await world.addVideo()];
    const own = await writeComment(id, owner);
    await world.say(id, stranger);
    await world.say(id, follower);
    await world.say(id, follower, 'Yes', own);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
    // The others are in the inbox.
    await expect(world.rowsFor(owner)).resolves.toHaveLength(3);
    await world.say(other, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(2);
    await world.letPass(owner, 59);
    await world.say(id, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(2);
    await world.letPass(owner, 2);
    await world.say(id, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(3);
  });

  it('is five in a day over all videos, and removing comments or videos gives none back', async () => {
    await world.addPhone(owner);
    const on = await Promise.all(Array.from({ length: COMMENT_PUSHES_PER_DAY + 2 }, () => world.addVideo()));
    for (const id of on.slice(0, COMMENT_PUSHES_PER_DAY)) {
      const { uuid } = await world.say(id, stranger);
      await db.delete(comments).where(eq(comments.uuid, uuid));
    }
    await db.delete(videos).where(eq(videos.id, on[0]));
    await db.delete(notifications).where(eq(notifications.recipientId, owner));
    const [sixth, later] = on.slice(COMMENT_PUSHES_PER_DAY);
    await world.say(sixth, stranger);
    await expect(spent()).resolves.toHaveLength(5);
    await world.letPass(owner, 23 * 60);
    await world.say(sixth, stranger);
    await expect(spent()).resolves.toHaveLength(5);
    await expect(world.queuedFor(owner)).resolves.toEqual([]);
    await world.letPass(owner, 61);
    await world.say(later, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
    // Nothing older than a day is kept.
    await expect(spent()).resolves.toHaveLength(1);
  });

  it('holds for comments at the same moment, from every instance', async () => {
    await world.addPhone(owner);
    const on = await Promise.all(Array.from({ length: 8 }, () => world.addVideo()));
    const events = await Promise.all(
      on.flatMap((id) => [stranger, follower].map(async (who) => commentEvent(await writeComment(id, who)))),
    );
    // Both writers, and each event twice.
    const send = [(event: SocialEvent) => world.work(event), publishSocialEvent];
    await Promise.all(events.flatMap((event, place) => [send[place % 2](event), world.work(event)]));

    await expect(world.rowsFor(owner)).resolves.toHaveLength(events.length);
    const queued = await world.queuedFor(owner);
    expect(queued).toHaveLength(COMMENT_PUSHES_PER_DAY);
    const videosPushed = (await spent()).map(({ videoId }) => videoId);
    expect(new Set(videosPushed).size).toBe(COMMENT_PUSHES_PER_DAY);
  });

  it('gives one push for two comments on one video at once', async () => {
    await world.addPhone(owner);
    const id = await world.addVideo();
    await Promise.all([world.say(id, stranger), world.say(id, follower)]);
    await expect(world.rowsFor(owner)).resolves.toHaveLength(2);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
  });

  it('holds after a restart, and drops what waited for over an hour', async () => {
    await world.addPhone(owner);
    const id = await world.addVideo();
    await world.say(id, stranger);
    await stopJobQueue();
    await startJobQueue();
    await world.say(id, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
    await world.letPass(owner, 61);
    await world.say(id, follower);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(2);
    // Both would go out now. The first says nothing that the second doesn't.
    const got = await world.deliver(owner);
    expect(got).toHaveLength(1);
    expect((await world.queuedFor(owner)).map(({ status }) => status).sort()).toEqual(['receipt', 'skipped']);
  });

  it('counts the hour from when it went out', async () => {
    await world.addPhone(owner);
    const id = await world.addVideo();
    await world.say(id, stranger);
    await world.letPass(owner, 55);
    await expect(world.deliver(owner)).resolves.toHaveLength(1);
    await world.letPass(owner, 10);
    await world.say(id, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
    // Asking what became of it doesn't start the hour again.
    const [before] = await spent();
    const [sent] = await world.queuedFor(owner);
    await db
      .update(notificationDeliveries)
      .set({ updatedAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(notificationDeliveries.id, sent.id));
    world.expo.mockResolvedValueOnce(Response.json({ data: { [sent.ticketId!]: { status: 'ok' } } }));
    // Nor does it stop because they read it meanwhile.
    await db.update(notifications).set({ createdAt: new Date(), readAt: new Date() });
    await deliverSprayNotification(await startJobQueue(), sent.id);
    await expect(spent()).resolves.toEqual([before]);
    await expect(world.queuedFor(owner)).resolves.toMatchObject([{ status: 'done' }]);
  });

  it('is not sent when the hour ends while it waits for its turn', async () => {
    await world.addPhone(owner);
    await world.say(await world.addVideo(), stranger);
    const { sent } = await db.transaction(async (tx) => {
      await lockCommentPushes(tx as DbTransaction, owner);
      const almost = sql`clock_timestamp() - interval '1 hour' + interval '1500 milliseconds'`;
      await db.update(notifications).set({ createdAt: almost }).where(eq(notifications.recipientId, owner));
      const waits = world.deliver(owner);
      await untilWaiting(1);
      const isOld = sql<boolean>`${notifications.createdAt} < clock_timestamp() - interval '1 hour'`;
      await expect
        .poll(() => db.select({ isOld }).from(notifications).where(eq(notifications.recipientId, owner)), {
          timeout: 5_000,
        })
        .toEqual([{ isOld: true }]);
      return { sent: waits };
    });
    await expect(sent).resolves.toEqual([]);
  });

  it('spends nothing without a phone, and keeps the notice when a push cannot be queued', async () => {
    const id = await world.addVideo();
    await world.say(id, stranger);
    await expect(spent()).resolves.toEqual([]);
    await world.addPhone(owner);
    vi.spyOn(await startJobQueue(), 'send').mockResolvedValueOnce(null);
    await world.say(id, stranger);
    await expect(world.rowsFor(owner)).resolves.toHaveLength(2);
    await expect(world.queuedFor(owner)).resolves.toEqual([]);
    await expect(spent()).resolves.toEqual([]);
    await world.say(id, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
  });
});

describe('what stops it between the notice and the phone', () => {
  const change = (input: object) =>
    climbVideoMutations.setClimbVideoNotificationSettings(null, { input }, viewer(owner));
  const block = (blockerId: string, blockedId: string) => db.insert(schema.userBlocks).values({ blockerId, blockedId });

  it.each<[string, (id: string, commentUuid: string) => unknown]>([
    ['the comment was removed', (_id, uuid) => db.delete(comments).where(eq(comments.uuid, uuid))],
    [
      'its writer deleted it',
      (_id, uuid) => db.update(comments).set({ deletedAt: new Date() }).where(eq(comments.uuid, uuid)),
    ],
    [
      'they read it',
      () => db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.recipientId, owner)),
    ],
    ['they block its writer', () => block(owner, stranger)],
    ['its writer blocks them', () => block(stranger, owner)],
    ['the video is hidden', (id) => db.update(videos).set({ hiddenAt: new Date() }).where(eq(videos.id, id))],
    ['the video is deleted', (id) => db.delete(videos).where(eq(videos.id, id))],
    ['they switched pushes off', () => change({ commentPushes: false })],
    ['they switched comments off', () => change({ comments: false })],
    [
      'comments are switched off for them',
      () => vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching'),
    ],
    ['nobody hosts videos now', () => vi.stubEnv('HOSTED_BETA_ENABLED', 'false')],
  ])('sends nothing when %s', async (_when, happens) => {
    await world.addPhone(owner);
    const id = await world.addVideo();
    const { uuid } = await world.say(id, stranger);
    await expect(world.queuedFor(owner)).resolves.toHaveLength(1);
    await happens(id, uuid);
    await expect(world.deliver(owner)).resolves.toEqual([]);
    await expect(world.queuedFor(owner)).resolves.toMatchObject([{ status: 'skipped' }]);
  });

  it('sends nothing to somebody who lost the wall, or to a writer who lost the video', async () => {
    await world.addPhone(owner);
    await world.addPhone(stranger);
    await world.letOnWall([owner]);
    const onWall = await world.addVideo({}, await world.addClimb(world.onWall));
    await world.say(onWall, world.people.insider);
    const id = await world.addVideo();
    await world.say(id, follower, 'Me too', await writeComment(id, stranger));
    const { resourceGrants: grants } = schema;
    await db.delete(grants).where(and(eq(grants.resourceId, world.wall), eq(grants.userId, owner)));
    const toOwner = await world.deliver(owner);
    expect(toOwner.map(({ data }) => data.videoId)).toEqual([id]);
    await block(owner, stranger);
    await expect(world.deliver(stranger)).resolves.toEqual([]);
  });

  it('queues none for whoever switched it off, but still tells them', async () => {
    await world.addPhone(owner);
    await change({ commentPushes: false });
    const id = await world.addVideo();
    await world.say(id, stranger);
    await expect(world.rowsFor(owner)).resolves.toHaveLength(1);
    await expect(world.queuedFor(owner)).resolves.toEqual([]);
    await expect(spent()).resolves.toEqual([]);
    // It is about pushes from now on.
    await change({ commentPushes: true });
    await expect(world.queuedFor(owner)).resolves.toEqual([]);
  });
});

it('never pushes a like, or a reply on anything but a video', async () => {
  await world.addPhone(owner);
  await world.addPhone(stranger);
  const id = await world.addVideo();
  const { climbUuid } = world.on;
  const vote = { actorId: stranger, entityType: 'climb_video' as const, entityId: id };
  await world.work({ ...vote, type: 'vote.cast', timestamp: Date.now(), metadata: { value: '1' } });
  await expect(world.rowsFor(owner)).resolves.toMatchObject([{ type: 'vote_on_climb_video' }]);

  const onClimb = { entityType: 'climb' as const, entityId: climbUuid, body: 'Nice' };
  const add = async (userId: string, parentCommentId?: number) =>
    (
      await db
        .insert(comments)
        .values({ ...onClimb, userId, uuid: randomUUID(), parentCommentId })
        .returning()
    )[0];
  const first = await add(stranger);
  await world.work(commentEvent(await add(follower, first.id), first.uuid));
  const [reply] = await world.rowsFor(stranger);
  expect(reply).toMatchObject({ type: 'comment_reply', entityType: 'climb' });
  await expect(world.queuedFor(owner)).resolves.toEqual([]);
  await expect(world.queuedFor(stranger)).resolves.toEqual([]);

  // Not even if one were queued.
  const [device] = await db
    .select()
    .from(schema.notificationDevices)
    .where(eq(schema.notificationDevices.userId, stranger));
  const { installationId, token, locale } = device;
  const delivery = {
    id: randomUUID(),
    notificationUuid: reply.uuid,
    recipientId: stranger,
    installationId,
    token,
    locale,
  };
  await db.insert(notificationDeliveries).values(delivery);
  await expect(world.deliver(stranger)).resolves.toEqual([]);
});
