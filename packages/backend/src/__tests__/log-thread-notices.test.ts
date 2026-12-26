import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { SocialEvent } from '@boardsesh/shared-schema';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { publishSocialEvent } from '../events';
import type { EventBroker } from '../events/event-broker';
import { NotificationWorker } from '../events/notification-worker';
import { onVideo, type ThreadPlace } from '../services/hosted-beta/log-thread';
import { removeOwnVideo } from '../services/hosted-beta/lifecycle';
import { pubsub } from '../pubsub/index';
import { logThreadWorld, type LogThreadWorld } from './helpers/log-thread-world';

const { notifications, votes, hostedBetaVideos: videos } = schema;
let world: LogThreadWorld;
type Person = keyof LogThreadWorld['people'];

/** Hands an event to the worker, the way it goes in production. */
let work: (event: SocialEvent) => Promise<void>;
const writers = [
  ['the worker', (event: SocialEvent) => work(event)],
  ['the backend itself, without Redis', publishSocialEvent],
] as const;
type Send = (typeof writers)[number][1];

beforeEach(async () => {
  world = await logThreadWorld();
  const broker = { startConsumer: (consume: typeof work) => void (work = consume) };
  new NotificationWorker(broker as unknown as EventBroker).start();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function likeAndTell(place: ThreadPlace, name: Person, send: Send = work) {
  await world.giveLike(place, name);
  const actorId = world.people[name];
  await send({ type: 'vote.cast', actorId, ...place, timestamp: Date.now(), metadata: { value: '1' } });
}
async function sayAndTell(place: ThreadPlace, name: Person, body: string, send: Send = work) {
  const written = await world.giveComment(place, name, body);
  const metadata = { commentUuid: written.uuid };
  await send({ type: 'comment.created', actorId: written.userId, ...place, timestamp: Date.now(), metadata });
  return written;
}
const unlike = (name: Person) => db.delete(votes).where(eq(votes.userId, world.people[name]));
const ownerInbox = async () =>
  (await world.noticesOf(world.people.owner)).map(({ type, entityId }) => [type, entityId]);
const stored = () => db.select().from(notifications).where(eq(notifications.recipientId, world.people.owner));

describe('a like', () => {
  it.each(writers)('%s tells of it once, whichever end they like the second time, however late', async (_w, send) => {
    const live = vi.spyOn(pubsub, 'publishNotificationEvent');
    const second = onVideo(await world.addVideo({ tickUuid: world.tickUuid }));
    await likeAndTell(world.video, 'stranger', send);
    await db.update(notifications).set({ createdAt: sql`NOW() - INTERVAL '40 days'` });
    for (const place of [world.log, second, world.video]) {
      await unlike('stranger');
      await expect(ownerInbox()).resolves.toEqual([]);
      await likeAndTell(place, 'stranger', send);
      // The one they had is back, because the like is somewhere on the log.
      await expect(ownerInbox()).resolves.toEqual([['vote_on_climb_video', world.videoId]]);
    }
    expect(live).toHaveBeenCalledTimes(1);

    await likeAndTell(world.log, 'follower', send);
    await unlike('follower');
    await db.update(notifications).set({ createdAt: sql`NOW() - INTERVAL '40 days'` });
    await likeAndTell(world.video, 'follower', send);
    await expect(stored()).resolves.toHaveLength(2);
    expect(live).toHaveBeenCalledTimes(2);
  });

  it.each(writers)('%s tells of one on another log, and by somebody else', async (_w, send) => {
    const otherLog = { ...world.log, entityId: await world.addLog(world.on) };
    const alone = onVideo(await world.addVideo());
    await likeAndTell(world.video, 'stranger', send);
    await likeAndTell(otherLog, 'stranger', send);
    await likeAndTell(alone, 'stranger', send);
    await likeAndTell(world.log, 'follower', send);
    await expect(stored()).resolves.toHaveLength(4);
  });
});

describe('a log that closed to others', () => {
  it('leaves the climber their notices, and nobody else a word', async () => {
    const parent = await sayAndTell(world.video, 'stranger', 'first');
    await likeAndTell(world.video, 'stranger');
    const reply = await world.giveComment(world.video, 'owner', 'a reply', parent.id);
    const metadata = { commentUuid: reply.uuid, parentCommentId: parent.uuid };
    const event: SocialEvent = {
      type: 'comment.reply',
      actorId: reply.userId,
      ...world.video,
      timestamp: Date.now(),
      metadata,
    };
    await work(event);
    const heard = async () => (await world.noticesOf(world.people.stranger)).map(({ type }) => type);
    await expect(heard()).resolves.toEqual(['comment_reply']);

    await world.setAudience(world.tickUuid, 'only_me');
    await expect(heard()).resolves.toEqual([]);
    await expect(ownerInbox()).resolves.toHaveLength(2);
    // Nor does one that is on its way get through, from either writer.
    await db.delete(notifications).where(eq(notifications.recipientId, world.people.stranger));
    const live = vi.spyOn(pubsub, 'publishNotificationEvent');
    for (const [, send] of writers) {
      await send(event);
    }
    expect(live).not.toHaveBeenCalled();
    const rows = await db.select().from(notifications).where(eq(notifications.recipientId, world.people.stranger));
    expect(rows).toEqual([]);
  });
});

describe('when their climber deletes the video', () => {
  it('the notices go to the log, as read as they were, and nothing is told twice', async () => {
    await likeAndTell(world.video, 'stranger');
    await likeAndTell(world.log, 'follower');
    await likeAndTell(world.video, 'member');
    await unlike('member');
    // From before a log and its videos had one conversation: told at both ends.
    await db.insert(notifications).values({
      uuid: 'told-twice-' + world.videoId,
      recipientId: world.people.owner,
      actorId: world.people.follower,
      type: 'vote_on_climb_video',
      ...world.video,
    });
    await world.giveLike(world.video, 'follower');
    await sayAndTell(world.video, 'stranger', 'Nice');
    const readAt = new Date('2026-12-01T12:00:00Z');
    await db.update(notifications).set({ readAt }).where(eq(notifications.actorId, world.people.stranger));

    const live = vi.spyOn(pubsub, 'publishNotificationEvent');
    await expect(removeOwnVideo(world.videoId, world.people.owner)).resolves.toBe(true);
    const inbox = await world.noticesOf(world.people.owner);
    expect(inbox.map(({ type, entityId, actorId, isRead }) => [type, entityId, actorId, isRead])).toEqual(
      expect.arrayContaining([
        ['vote_on_tick', world.tickUuid, world.people.stranger, true],
        ['vote_on_tick', world.tickUuid, world.people.follower, false],
        ['comment_on_tick', world.tickUuid, world.people.stranger, true],
      ]),
    );
    await expect(stored()).resolves.toHaveLength(3);
    expect(live).not.toHaveBeenCalled();
    // Liked again on the log after that: no news.
    await unlike('stranger');
    await likeAndTell(world.log, 'stranger');
    await expect(stored()).resolves.toHaveLength(3);
  });

  it('one about a like that is on another video by now stays, so that like isn’t told again', async () => {
    const second = onVideo(await world.addVideo({ tickUuid: world.tickUuid }));
    await likeAndTell(world.video, 'stranger');
    await unlike('stranger');
    await likeAndTell(second, 'stranger');
    await removeOwnVideo(world.videoId, world.people.owner);
    await expect(ownerInbox()).resolves.toEqual([['vote_on_tick', world.tickUuid]]);
    const live = vi.spyOn(pubsub, 'publishNotificationEvent');
    await unlike('stranger');
    await likeAndTell(second, 'stranger');
    await expect(stored()).resolves.toHaveLength(1);
    expect(live).not.toHaveBeenCalled();
  });

  it('a push about a comment that is still waiting doesn’t go out for a video that is gone', async () => {
    await sayAndTell(world.video, 'stranger', 'Nice');
    await removeOwnVideo(world.videoId, world.people.owner);
    const about = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientId, world.people.owner),
          inArray(notifications.type, ['comment_on_climb_video', 'comment_reply']),
        ),
      );
    expect(about).toEqual([]);
    await expect(db.select().from(videos).where(eq(videos.id, world.videoId))).resolves.toEqual([]);
  });
});
