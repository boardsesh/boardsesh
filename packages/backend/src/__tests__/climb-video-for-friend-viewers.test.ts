import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { mutualFollowCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { socialNotificationQueries } from '../graphql/resolvers/social/notifications';
import { threadsForAdmins, videosUnderLog } from '../services/hosted-beta/log-thread';
import { refitVideos } from '../services/hosted-beta/logs';
import { saveWatches } from '../services/hosted-beta/watches';
import { climbVideoFeedWorld } from './helpers/climb-video-feed-world';
import { climbVideoLogWorld, type ClimbVideoLogWorld } from './helpers/climb-video-log-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { everybody, type Person } from './helpers/climb-video-sight';
import { signedOut, viewer } from './helpers/climb-video-world';
import { agreeToRules, comment, thread, writeComment } from './helpers/video-comments';
import { like } from './helpers/video-likes';

const { hostedBetaVideos: videos, notifications, climbVideoNotices, climbVideoReports, userBlocks, users } = schema;
type Name = keyof ClimbVideoLogWorld['people'];
type Video = Partial<typeof videos.$inferInsert>;

/** `owner` filmed `follower`, unless a test says somebody else. */
let world: ClimbVideoLogWorld;
const filmed = (friend: Name = 'follower', change: Video = {}, on = world.on) =>
  world.addVideo({ awaitingSince: new Date(), forUserId: world.people[friend], ...change }, on);

const nothing = { climb: 'nothing', profile: 'nothing', single: 'nothing', link: 'nothing', batch: 'nothing' };
/** By its id, and on no list. */
const byId = { ...nothing, single: 'watch', link: 'watch', batch: 'watch' };
const everywhere = { climb: 'watch', profile: 'watch', single: 'watch', link: 'watch', batch: 'watch' };

/** What everybody sees of it. Whoever isn't named sees nothing. */
async function expectSeen(id: string, expected: Partial<Record<Person, object>>, on = world.on) {
  const seen = Object.fromEntries(
    await Promise.all(everybody.map(async (person) => [person, await world.look(person, id, on)])),
  );
  expect(seen).toEqual(Object.fromEntries(everybody.map((person) => [person, expected[person] ?? nothing])));
}

beforeEach(async () => {
  world = await climbVideoLogWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a video that waits for a friend’s yes', () => {
  it('is there for whoever filmed it, and for the friend by its id alone', async () => {
    const id = await filmed();
    await expectSeen(id, { owner: everywhere, follower: byId });
    // Nor on the profile of the friend, for anybody.
    for (const person of everybody) {
      await expect(world.look(person, id, world.on, world.people.follower)).resolves.toMatchObject({
        profile: 'nothing',
      });
    }
  });

  it('is there for everybody once it no longer waits', async () => {
    const id = await filmed();
    const { owner: filmedById, follower: userId } = world.people;
    await db.update(videos).set({ userId, filmedById, awaitingSince: null, forUserId: null }).where(eq(videos.id, id));
    for (const person of everybody) {
      await expect(world.look(person, id, world.on, userId)).resolves.toEqual(everywhere);
    }
  });

  it('stays hidden when the account of the friend is gone', async () => {
    const id = await filmed();
    await db.delete(users).where(eq(users.id, world.people.follower));
    const [row] = await db.select().from(videos).where(eq(videos.id, id));
    expect(row).toMatchObject({ userId: world.people.owner, forUserId: null, awaitingSince: expect.any(Date) });
    await expectSeen(id, { owner: everywhere });
  });

  it('is there for nobody when the account of whoever filmed it is gone', async () => {
    const id = await filmed();
    await db.delete(users).where(eq(users.id, world.people.owner));
    await expectSeen(id, {});
  });

  it.each<[string, Video]>([
    ['is hidden', { hiddenAt: new Date() }],
    ['is taken down', { hiddenAt: new Date(), takenDownAt: new Date() }],
  ])('is gone for the friend when it %s', async (_name, change) => {
    await expectSeen(await filmed('follower', change), { owner: everywhere });
  });

  it('is gone for the friend while it has no files', async () => {
    const id = await filmed('follower', { status: 'PROCESSING', generation: null, width: null, height: null });
    await expect(world.look('follower', id, world.on)).resolves.toEqual(nothing);
  });

  it('is gone for a friend who reported it', async () => {
    const id = await filmed();
    const reporterId = world.people.follower;
    await db.insert(climbVideoReports).values({ videoId: id, reporterId, reason: 'NOT_THE_CLIMB' });
    await expectSeen(id, { owner: everywhere });
  });

  it.each<[string, Name, Name]>([
    ['the friend blocks whoever filmed it', 'follower', 'owner'],
    ['whoever filmed it blocks the friend', 'owner', 'follower'],
  ])('is gone for the friend when %s', async (_name, blocker, blocked) => {
    const id = await filmed();
    await db.insert(userBlocks).values({ blockerId: world.people[blocker], blockedId: world.people[blocked] });
    await expectSeen(id, { owner: everywhere });
  });

  it('is only for a friend who may open the climb', async () => {
    const onWall = await world.addClimb(world.onWall);
    await world.letOnWall([world.people.owner]);
    await expectSeen(await filmed('member', {}, onWall), { owner: everywhere, member: byId }, onWall);
    await expectSeen(await filmed('follower', {}, onWall), { owner: everywhere }, onWall);
    const unlisted = await world.addClimb({ isListed: false });
    await expectSeen(await filmed('setter', {}, unlisted), { owner: everywhere }, unlisted);
  });

  it('takes no likes and no comments, from either of the two', async () => {
    await agreeToRules(Object.values(world.people));
    const id = await filmed();
    for (const name of ['owner', 'follower', 'stranger'] as const) {
      const ctx = viewer(world.people[name]);
      await expect(like(id, ctx)).rejects.toThrow('Content not available');
      await expect(comment(id, ctx)).rejects.toThrow('Content not available');
      await expect(thread(id, ctx)).resolves.toEqual([]);
    }
  });

  it('keeps its conversation closed, also when there is something in it', async () => {
    const id = await filmed();
    const { owner, follower } = world.people;
    await writeComment(id, follower);
    await db.insert(schema.votes).values({ userId: owner, entityType: 'climb_video', entityId: id, value: 1 });
    for (const name of ['owner', 'follower'] as const) {
      const ctx = viewer(world.people[name]);
      await expect(thread(id, ctx)).resolves.toEqual([]);
      await expect(climbVideoQueries.climbVideo(null, { id }, ctx)).resolves.toMatchObject({
        commentCount: 0,
        viewerLiked: false,
      });
    }
  });

  it('is not under a log, even if it named one', async () => {
    const log = await world.addLog(world.on);
    const waiting = await filmed('follower', { tickUuid: log });
    await expect(videosUnderLog(log, world.people.stranger)).resolves.toBeNull();
    const posted = await world.addVideo({ tickUuid: log });
    await expect(videosUnderLog(log, world.people.stranger)).resolves.toEqual({ canWatchOne: true });
    expect([...(await threadsForAdmins([posted])).values()].flat().map(({ entityId }) => entityId)).toEqual([
      posted,
      log,
    ]);
    await expect(world.look('stranger', waiting, world.on)).resolves.toEqual(nothing);
  });

  it('is not in what the friend watched', async () => {
    const id = await filmed();
    const watcher = world.people.follower;
    const [videoId, detail, watchedAt] = [await world.addVideo(), null, new Date()];
    const looks = [id, videoId].map((watched) => ({ videoId: watched, watchedAt, detail }));
    await saveWatches(watcher, looks, new Date());
    const { climbVideoWatches: watches } = schema;
    const saved = await db.select({ id: watches.videoId }).from(watches).where(eq(watches.userId, watcher));
    expect(saved).toEqual([{ id: videoId }]);
  });

  it('is not on the wall yet for its owner', async () => {
    const onWall = await world.addClimb(world.onWall);
    await world.letOnWall([world.people.owner]);
    const id = await filmed('member', {}, onWall);
    await expect(world.takeOffWall(id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_UNAVAILABLE'));
    const [row] = await db.select().from(videos).where(eq(videos.id, id));
    expect(row).toMatchObject({ hiddenAt: null, takenDownAt: null });
  });

  it('never goes on a log of whoever filmed it', async () => {
    const id = await filmed();
    const own = await world.addVideo();
    const log = await world.addLog(world.on);
    await refitVideos();
    await expect(world.storedLog(own)).resolves.toBe(log);
    await expect(world.storedLog(id)).resolves.toBeNull();
    await expect(world.setLog(id, log)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LOG'));
    await expect(world.storedLog(id)).resolves.toBeNull();
  });
});

it('is in nobody’s feed, nor that of the friend', async () => {
  const feedWorld = await climbVideoFeedWorld();
  await feedWorld.fillBar();
  await feedWorld.post('posted');
  await feedWorld.post('waiting', { awaitingSince: new Date(), forUserId: feedWorld.watcher });
  for (const ctx of [feedWorld.me, viewer(feedWorld.people.setter), signedOut()]) {
    const names = await feedWorld.feedNames(ctx);
    expect(names).toContain('posted');
    expect(names).not.toContain('waiting');
  }
});

describe('the notices', () => {
  /** A notice as posting and answering will write it. */
  async function tell(type: (typeof notifications.$inferInsert)['type'], to: Name, from: Name, videoId: string) {
    const uuid = randomUUID();
    const [recipientId, actorId] = [world.people[to], world.people[from]];
    await db.insert(notifications).values({ uuid, type, recipientId, actorId, entityId: videoId });
    await db.insert(climbVideoNotices).values({ notificationUuid: uuid, videoId, ...world.on });
  }
  async function inbox(name: Name) {
    const ctx = viewer(world.people[name]);
    const { notifications: list } = await socialNotificationQueries.notifications(null, {}, ctx);
    const { groups } = await socialNotificationQueries.groupedNotifications(null, {}, ctx);
    const unread = await socialNotificationQueries.unreadNotificationCount(null, {}, ctx);
    expect(groups.map(({ type }) => type)).toEqual(list.map(({ type }) => type));
    expect(unread).toBe(list.length);
    return list;
  }

  it('asks the friend for as long as the video waits', async () => {
    const id = await filmed();
    await tell('climb_video_for_you', 'follower', 'owner', id);
    await expect(inbox('follower')).resolves.toMatchObject([
      {
        type: 'climb_video_for_you',
        actorId: world.people.owner,
        climbVideoNotice: { videoId: id },
        climbUuid: world.on.climbUuid,
      },
    ]);
    await db.update(videos).set({ awaitingSince: null, forUserId: null }).where(eq(videos.id, id));
    await expect(inbox('follower')).resolves.toEqual([]);
  });

  it('asks nobody else, and nobody once one blocks the other', async () => {
    const id = await filmed();
    await tell('climb_video_for_you', 'stranger', 'owner', id);
    await tell('climb_video_for_you', 'follower', 'owner', id);
    await expect(inbox('stranger')).resolves.toEqual([]);
    await db.insert(userBlocks).values({ blockerId: world.people.owner, blockedId: world.people.follower });
    await expect(inbox('follower')).resolves.toEqual([]);
  });

  it.each(['climb_video_approved', 'climb_video_not_approved'] as const)(
    '%s stays without a video, until one blocks the other',
    async (type) => {
      await tell(type, 'owner', 'follower', randomUUID());
      await expect(inbox('owner')).resolves.toMatchObject([{ type, actorId: world.people.follower }]);
      await db.insert(userBlocks).values({ blockerId: world.people.follower, blockedId: world.people.owner });
      await expect(inbox('owner')).resolves.toEqual([]);
    },
  );
});

it('mutualFollowCondition wants both of the two to follow', async () => {
  const { owner, follower, stranger, pending } = world.people;
  const areFriends = async (one: string, other: string | null) => {
    const [row] = await db
      .select({ isFriend: mutualFollowCondition(users.id, other).mapWith(Boolean) })
      .from(users)
      .innerJoin(sql`(SELECT 1) one_row`, sql`true`)
      .where(eq(users.id, one));
    return row.isFriend;
  };
  await expect(areFriends(owner, follower)).resolves.toBe(false);
  await expect(areFriends(follower, owner)).resolves.toBe(false);
  await db.insert(schema.userFollows).values({ followerId: owner, followingId: follower });
  await expect(areFriends(owner, follower)).resolves.toBe(true);
  await expect(areFriends(follower, owner)).resolves.toBe(true);
  await expect(areFriends(owner, stranger)).resolves.toBe(false);
  await expect(areFriends(owner, pending)).resolves.toBe(false);
  await expect(areFriends(owner, null)).resolves.toBe(false);
});
