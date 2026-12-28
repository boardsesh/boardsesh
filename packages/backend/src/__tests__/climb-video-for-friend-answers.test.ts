import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { postingSwitch } from '../services/hosted-beta/switches';
import { blockUser } from '../services/user-blocks';
import { climbVideoFriendWorld, type ClimbVideoFriendWorld } from './helpers/climb-video-friend-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { comment } from './helpers/video-comments';

const { hostedBetaVideos: videos, notifications, userFollows, userProfiles, users } = schema;
const DAY = 24 * 60 * 60 * 1000;
const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');
const everywhere = { climb: 'watch', profile: 'watch', single: 'watch', link: 'watch', batch: 'watch' };
let world: ClimbVideoFriendWorld;
let filmer: string;
let friend: string;

beforeEach(async () => {
  world = await climbVideoFriendWorld();
  ({ filmer, friend } = world);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const approved = () => ({ type: 'climb_video_approved', actorId: friend });
const notApproved = () => ({ type: 'climb_video_not_approved', actorId: friend });
const isGone = async (id: string) => {
  expect(await world.row(id)).toBeUndefined();
  expect(world.worker.jobs.get(id)?.status).toBe('deleted');
};

describe('yes', () => {
  it('makes it the friend’s own video, on their profile and their log', async () => {
    const id = await world.filmed();
    const log = await world.addLog(world.on, { userId: friend });
    await expect(world.approve(id, { tickUuid: log })).resolves.toMatchObject({
      id,
      isMine: true,
      climber: { id: friend },
      waitingFor: null,
      filmedBy: { id: filmer, displayName: 'owner' },
      logUuid: log,
    });
    expect(await world.row(id)).toMatchObject({
      userId: friend,
      filmedById: filmer,
      awaitingSince: null,
      forUserId: null,
      tickUuid: log,
    });
    await expect(world.ownAudience(id)).resolves.toBeUndefined();
    for (const person of ['signedOut', 'stranger', 'owner', 'follower'] as const) {
      await expect(world.look(person, id, world.on, friend)).resolves.toEqual(everywhere);
    }
    await expect(world.noticesOf(filmer)).resolves.toMatchObject([{ ...approved(), entityId: id }]);
    await expect(world.waitingFor()).resolves.toEqual([]);
    await expect(comment(id, viewer(world.people.stranger))).resolves.toBeTruthy();
  });

  it('has the audience of the log', async () => {
    const id = await world.filmed();
    const log = await world.addLog(world.on, { userId: friend });
    await world.setAudience(log, 'only_me', 'tick', friend);
    await world.approve(id, { tickUuid: log });
    await expect(world.look('follower', id, world.on, friend)).resolves.toEqual(everywhere);
    for (const person of ['owner', 'stranger'] as const) {
      await expect(world.look(person, id, world.on, friend)).resolves.toMatchObject({ single: 'nothing' });
    }
  });

  it('waits, closed, for a log that is still on its way', async () => {
    const id = await world.filmed();
    const uuid = randomUUID();
    await world.approve(id, { tickUuid: uuid });
    await expect(world.look('stranger', id, world.on, friend)).resolves.toMatchObject({ single: 'nothing' });
    await world.addLog(world.on, { userId: friend, uuid });
    await expect(world.look('stranger', id, world.on, friend)).resolves.toEqual(everywhere);
  });

  it('never opens it further than a log of theirs that doesn’t fit', async () => {
    const id = await world.filmed();
    const other = await world.addLog(await world.addClimb(), { userId: friend });
    await world.setAudience(other, 'only_me', 'tick', friend);
    await world.approve(id, { tickUuid: other });
    await expect(world.ownAudience(id)).resolves.toBe('only_me');
    await expect(world.look('stranger', id, world.on, friend)).resolves.toMatchObject({ single: 'nothing' });
  });

  it('is the same yes when it is said twice, at once or later', async () => {
    const id = await world.filmed();
    const answers = await Promise.all([world.approve(id), world.approve(id)]);
    expect(answers.map((video) => video.id)).toEqual([id, id]);
    await expect(world.approve(id)).resolves.toMatchObject({ id });
    await expect(world.noticesOf(filmer)).resolves.toHaveLength(1);
  });

  it('is only for the friend, while it waits', async () => {
    const id = await world.filmed();
    for (const ctx of [world.climber, viewer(world.people.stranger)]) {
      await expect(world.approve(id, {}, ctx)).rejects.toMatchObject(unavailable);
      await expect(climbVideoQueries.climbVideosForMe(null, {}, ctx)).resolves.toEqual([]);
    }
    await expect(climbVideoQueries.climbVideosForMe(null, {}, signedOut())).resolves.toEqual([]);
    // Their own video, that nobody filmed for them.
    const own = await world.addVideo({ userId: friend });
    await expect(world.approve(own)).rejects.toMatchObject(unavailable);
  });

  it('needs what a post of their own needs', async () => {
    const id = await world.filmed();
    const own = await world.addVideo({ userId: friend });
    await expect(world.approve(id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_SLOT_TAKEN'));
    await world.cancel(own, world.friendCtx);
    await db.insert(schema.climbVideoPostingStops).values({ userId: friend });
    await expect(world.approve(id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_POSTING_STOPPED'));
    await db.delete(schema.climbVideoPostingStops);
    await db.delete(schema.climbVideoRulesAcceptances).where(eq(schema.climbVideoRulesAcceptances.userId, friend));
    await expect(world.approve(id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_RULES'));
    const posting = vi.spyOn(postingSwitch, 'isOnFor').mockResolvedValue(false);
    await expect(world.approve(id)).rejects.toMatchObject(unavailable);
    posting.mockRestore();
    expect(await world.row(id)).toMatchObject({ userId: filmer, forUserId: friend });
    await expect(world.waitingFor()).resolves.toEqual([id]);
  });

  it('works after they stopped following each other', async () => {
    const id = await world.filmed();
    await db.delete(userFollows);
    await expect(world.approve(id)).resolves.toMatchObject({ id });
  });

  it('leaves whoever filmed it no say', async () => {
    const id = await world.filmed();
    await world.approve(id);
    await expect(world.cancel(id)).rejects.toMatchObject(unavailable);
    const setBoard = climbVideoMutations.setClimbVideoBoard(null, { id, boardUuid: null }, world.climber);
    await expect(setBoard).rejects.toMatchObject(unavailable);
    expect(await world.row(id)).toMatchObject({ userId: friend });
    await expect(world.cancel(id, world.friendCtx)).resolves.toBe(true);
    await isGone(id);
  });
});

describe('the name of whoever filmed it', () => {
  const nameFor = async (id: string, ctx: Parameters<typeof climbVideoQueries.climbVideo>[2]) =>
    (await climbVideoQueries.climbVideo(null, { id }, ctx))?.filmedBy?.id ?? null;

  it('is only for who may know, and always for the friend', async () => {
    const id = await world.filmed();
    await world.approve(id);
    await db.insert(userProfiles).values({ userId: filmer, isPrivate: true });
    await expect(nameFor(id, signedOut())).resolves.toBeNull();
    await expect(nameFor(id, viewer(world.people.stranger))).resolves.toBeNull();
    await expect(nameFor(id, viewer(world.people.insider))).resolves.toBe(filmer);
    await db.delete(userFollows);
    await expect(nameFor(id, world.friendCtx)).resolves.toBe(filmer);
    await expect(nameFor(id, world.climber)).resolves.toBe(filmer);
    await db.insert(schema.userBlocks).values({ blockerId: filmer, blockedId: friend });
    await expect(nameFor(id, world.friendCtx)).resolves.toBeNull();
  });

  it('goes with their account, and the video stays', async () => {
    const id = await world.filmed();
    await world.approve(id);
    await db.delete(users).where(eq(users.id, filmer));
    await runHostedBetaCleanup();
    await expect(climbVideoQueries.climbVideo(null, { id }, signedOut())).resolves.toMatchObject({ filmedBy: null });
  });
});

describe('no', () => {
  it('deletes it, and tells whoever filmed it', async () => {
    const id = await world.filmed();
    await expect(world.decline(id)).resolves.toBe(true);
    await isGone(id);
    await expect(world.noticesOf(filmer)).resolves.toMatchObject([{ ...notApproved(), entityId: id }]);
    await expect(world.decline(id)).resolves.toBe(true);
    await expect(world.noticesOf(filmer)).resolves.toHaveLength(1);
  });

  it('is only for the friend, and too late after a yes', async () => {
    const id = await world.filmed();
    await world.decline(id, viewer(world.people.stranger));
    await expect(world.decline(id, world.climber)).rejects.toMatchObject(unavailable);
    expect(await world.row(id)).toMatchObject({ userId: filmer });
    await world.approve(id);
    await expect(world.decline(id)).rejects.toMatchObject(unavailable);
    expect(await world.row(id)).toMatchObject({ userId: friend });
  });

  it('works while posting and watching are off', async () => {
    const id = await world.filmed();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting=false,climb-video-watching=false');
    await expect(world.decline(id)).resolves.toBe(true);
    await isGone(id);
  });
});

describe('without an answer', () => {
  const wait = (id: string, days: number) =>
    db
      .update(videos)
      .set({ awaitingSince: new Date(Date.now() - days * DAY) })
      .where(eq(videos.id, id));

  it('it is deleted after 30 days, and whoever filmed it hears so once', async () => {
    const id = await world.filmed();
    await wait(id, 29);
    await runHostedBetaCleanup();
    await expect(world.waitingFor()).resolves.toEqual([id]);
    await wait(id, 31);
    await runHostedBetaCleanup();
    await runHostedBetaCleanup();
    await isGone(id);
    await expect(world.noticesOf(filmer)).resolves.toMatchObject([notApproved()]);
  });

  it('it stays for an admin who still has to look at it', async () => {
    const id = await world.filmed();
    await world.report(id, 'NOT_THE_CLIMB', viewer(friend));
    await expect(world.waitingFor()).resolves.toEqual([]);
    await expect(world.approve(id)).rejects.toMatchObject(unavailable);
    await wait(id, 31);
    await runHostedBetaCleanup();
    await expect(world.inQueue(id)).resolves.toBeTruthy();
    await world.decide(id, 'LEAVE_UP');
    await runHostedBetaCleanup();
    await isGone(id);
  });

  it('it can be cancelled, and the friend no longer sees that it was there', async () => {
    const id = await world.filmed();
    await expect(world.cancel(id)).resolves.toBe(true);
    await isGone(id);
    await expect(world.waitingFor()).resolves.toEqual([]);
    await expect(world.approve(id)).rejects.toMatchObject(unavailable);
    await expect(world.noticesOf(filmer)).resolves.toEqual([]);
  });

  it('it goes with the account of the friend, and names nobody', async () => {
    const id = await world.filmed();
    await db.delete(users).where(eq(users.id, friend));
    await runHostedBetaCleanup();
    await isGone(id);
    await expect(world.noticesOf(filmer)).resolves.toMatchObject([{ ...notApproved(), actorId: null }]);
  });

  it('it goes with the account of whoever filmed it', async () => {
    const id = await world.filmed();
    await db.delete(users).where(eq(users.id, filmer));
    await runHostedBetaCleanup();
    await isGone(id);
  });
});

describe('two things at once', () => {
  it.each([
    ['a no', () => world.decline],
    ['a cancel', () => world.cancel],
  ])('a yes and %s: one of them counts, and the other hears so', async (_name, other) => {
    const id = await world.filmed();
    const [yes, no] = await Promise.allSettled([world.approve(id), other()(id)]);
    const row = await world.row(id);
    if (yes.status === 'fulfilled') {
      expect(no).toMatchObject({ status: 'rejected', reason: unavailable });
      expect(row).toMatchObject({ userId: friend, filmedById: filmer });
    } else {
      expect(yes.reason).toMatchObject(unavailable);
      expect(no).toMatchObject({ status: 'fulfilled', value: true });
      expect(row).toBeUndefined();
    }
  });

  it.each([
    ['the friend', () => [friend, filmer] as const],
    ['whoever filmed it', () => [filmer, friend] as const],
  ])('a yes and a block by %s: it is the friend’s, or it is gone', async (_name, sides) => {
    const id = await world.filmed();
    const [blocker, blocked] = sides();
    const [yes] = await Promise.allSettled([world.approve(id), blockUser(blocker, blocked)]);
    const row = await world.row(id);
    expect(row?.userId ?? null).toBe(yes.status === 'fulfilled' ? friend : null);
    expect(row?.awaitingSince && row.userId).toBeFalsy();
  });
});

describe('a block', () => {
  it('ends everything that waits between the two, both ways, and tells nobody', async () => {
    const [mine, theirs, other] = [
      await world.filmed(),
      await world.addVideo({ userId: friend, forUserId: filmer, awaitingSince: new Date() }),
      await world.addVideo({ forUserId: world.people.insider, awaitingSince: new Date() }),
    ];
    const kept = await world.filmed(await world.addClimb());
    await world.approve(kept);
    await blockUser(friend, filmer);
    const left = await db.select().from(notifications);
    expect(left.filter(({ recipientId }) => [filmer, friend].includes(recipientId))).toEqual([]);
    await runHostedBetaCleanup();
    await isGone(mine);
    await isGone(theirs);
    expect(await world.row(other)).toMatchObject({ userId: filmer });
    expect(await world.row(kept)).toMatchObject({ userId: friend, filmedById: filmer });
    await expect(world.noticesOf(filmer)).resolves.toEqual([]);
  });
});
