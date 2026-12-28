import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { privacyMutations } from '../graphql/resolvers/privacy';
import { postingSwitch } from '../services/hosted-beta/switches';
import { blockUser } from '../services/user-blocks';
import { climbVideoFriendWorld, type ClimbVideoFriendWorld } from './helpers/climb-video-friend-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';

const { hostedBetaVideos: videos, userFollows, userProfiles, users } = schema;
const notForThem = refusedWith('CLIMB_VIDEO_FRIEND');
let world: ClimbVideoFriendWorld;

beforeEach(async () => {
  world = await climbVideoFriendWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a video for a friend', () => {
  it('waits for them, on no log and closed to everybody', async () => {
    const log = await world.addLog(world.on);
    const input = world.input({ forUserId: world.friend, tickUuid: log });
    await expect(world.send(input)).resolves.toMatchObject({ state: 'UPLOADING' });
    expect(await world.row(input.id)).toMatchObject({
      userId: world.filmer,
      forUserId: world.friend,
      awaitingSince: expect.any(Date),
      filmedById: null,
      tickUuid: null,
    });
    await expect(world.ownAudience(input.id)).resolves.toBe('only_me');
    // The friend hears of it once it is there to watch, and once.
    await expect(world.waitingFor()).resolves.toEqual([]);
    await expect(world.noticesOf(world.friend)).resolves.toEqual([]);
    await world.finish(input.id);
    await world.send(input);
    await expect(world.waitingFor()).resolves.toEqual([input.id]);
    await expect(world.noticesOf(world.friend)).resolves.toEqual([
      { type: 'climb_video_for_you', actorId: world.filmer, entityId: input.id },
    ]);
    for (const name of ['stranger', 'setter', 'insider'] as const) {
      await expect(world.look(name, input.id, world.on)).resolves.toMatchObject({
        climb: 'nothing',
        single: 'nothing',
      });
    }
  });

  it('says whose yes it waits for, to those two', async () => {
    const id = await world.filmed();
    const waitingFor = { id: world.friend, displayName: 'follower' };
    for (const [ctx, isMine] of [
      [world.climber, true],
      [world.friendCtx, false],
    ] as const) {
      await expect(climbVideoQueries.climbVideo(null, { id }, ctx)).resolves.toMatchObject({
        isMine,
        waitingFor,
        filmedBy: null,
        climber: { id: world.filmer },
      });
    }
  });

  it('is the same video when the phone asks again, and never another one', async () => {
    const input = world.input({ forUserId: world.friend });
    await world.send(input);
    await expect(world.send(input)).resolves.toMatchObject({ state: 'UPLOADING' });
    const reused = refusedWith('CLIMB_VIDEO_ID_REUSED');
    await expect(world.send({ ...input, forUserId: undefined })).rejects.toMatchObject(reused);
    await expect(world.send({ ...input, forUserId: world.people.insider })).rejects.toMatchObject(reused);
    const own = world.input(await world.addClimb());
    await world.send(own);
    await expect(world.send({ ...own, forUserId: world.friend })).rejects.toMatchObject(reused);
  });

  it('stays the same video for whoever filmed it once the friend said yes', async () => {
    const input = world.input({ forUserId: world.friend });
    await world.send(input);
    await world.finish(input.id);
    await world.approve(input.id);
    await expect(world.send(input)).resolves.toMatchObject({ id: input.id, state: 'READY', urls: [] });
    await expect(world.send({ ...input, forUserId: undefined })).rejects.toMatchObject(
      refusedWith('CLIMB_VIDEO_ID_REUSED'),
    );
  });

  it('never turns into the climber’s own when the friend’s account is gone', async () => {
    const input = world.input({ forUserId: world.friend });
    await world.send(input);
    await db.delete(users).where(eq(users.id, world.friend));
    await expect(world.send({ ...input, forUserId: undefined })).rejects.toMatchObject(
      refusedWith('CLIMB_VIDEO_ID_REUSED'),
    );
    expect(await world.row(input.id)).toMatchObject({ forUserId: null, awaitingSince: expect.any(Date) });
  });

  it('has no audience for whoever filmed it to choose', async () => {
    vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
    const entityId = await world.filmed();
    const input = { entityType: 'beta', entityId, audience: 'public', privacyRevision: 0 };
    await expect(privacyMutations.setContentAudience(null, { input }, world.climber)).rejects.toMatchObject(
      refusedWith('NOT_FOUND'),
    );
    await expect(world.ownAudience(entityId)).resolves.toBe('only_me');
  });

  it.each(['', 'a\0b'])('is refused for an id that is nobody’s, and not read as their own: %j', async (forUserId) => {
    const input = world.input({ forUserId });
    await expect(world.send(input)).rejects.toThrow();
    expect(await world.row(input.id)).toBeUndefined();
  });
});

describe('who it can be for', () => {
  const refused = async (forUserId: string, on = world.on) => {
    const input = world.input({ ...on, forUserId });
    await expect(world.send(input)).rejects.toMatchObject(notForThem);
    expect(await world.row(input.id)).toBeUndefined();
  };
  const unfollow = (followerId: string, followingId: string) =>
    db.delete(userFollows).where(and(eq(userFollows.followerId, followerId), eq(userFollows.followingId, followingId)));

  it('nobody who follows one way only, whichever way', async () => {
    // Follows the climber, who doesn't follow back.
    await refused(world.people.insider);
    await refused(world.people.pending);
    await db.insert(userFollows).values({ followerId: world.filmer, followingId: world.people.stranger });
    await refused(world.people.stranger);
    await unfollow(world.friend, world.filmer);
    await refused(world.friend);
  });

  it('not themself, and nobody who isn’t there', async () => {
    await refused(world.filmer);
    await refused('nobody');
  });

  it('nobody in a block, even with a follow that was left', async () => {
    await db.insert(schema.userBlocks).values({ blockerId: world.friend, blockedId: world.filmer });
    await refused(world.friend);
  });

  it('nobody who can’t open the climb', async () => {
    await refused(world.friend, await world.addClimb({ userId: world.filmer, isDraft: true }));
    await refused(world.friend, await world.addClimb({ userId: world.filmer, isListed: false }));
    const onWall = await world.addClimb(world.onWall);
    await world.letOnWall([world.filmer]);
    await refused(world.friend, onWall);
    await world.letOnWall([world.friend]);
    await expect(world.send(world.input({ ...onWall, forUserId: world.friend }))).resolves.toBeTruthy();
  });

  it('nobody who can’t have videos themself', async () => {
    const { friend } = world;
    const switches = vi.spyOn(postingSwitch, 'isOnFor').mockImplementation(async (userId) => userId !== friend);
    await refused(friend);
    switches.mockRestore();
    // This one never shows. They hear it themself, when they say yes.
    await db.insert(schema.climbVideoPostingStops).values({ userId: friend });
    await expect(world.send(world.input({ forUserId: friend }))).resolves.toBeTruthy();
  });

  it('a block and a post at once leave nothing that waits', async () => {
    const input = world.input({ forUserId: world.friend });
    const [posted] = await Promise.allSettled([world.send(input), blockUser(world.friend, world.filmer)]);
    if (posted.status === 'rejected') {
      expect(posted.reason).toMatchObject(notForThem);
    }
    expect((await world.row(input.id))?.userId ?? null).toBeNull();
  });
});

describe('how many', () => {
  const add = (change: Partial<typeof videos.$inferInsert>) => world.addVideo(change);
  const waiting = () => ({ forUserId: world.friend, awaitingSince: new Date() });

  it('one of each on a climb: the climber’s own, and one for every friend', async () => {
    const { insider } = world.people;
    await db.insert(userFollows).values({ followerId: world.filmer, followingId: insider });
    await world.filmed();
    await expect(world.send(world.input())).resolves.toBeTruthy();
    await expect(world.send(world.input({ forUserId: insider }))).resolves.toBeTruthy();
    for (const change of [{}, { forUserId: world.friend }]) {
      await expect(world.send(world.input(change))).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_SLOT_TAKEN'));
    }
  });

  it('at most 20 that wait for one friend', async () => {
    const before = new Date(Date.now() - 48 * 60 * 60 * 1000);
    for (let index = 0; index < 20; index += 1) {
      await add({ ...waiting(), postedAt: before, climbUuid: `old-${index}` });
    }
    const limit = refusedWith('CLIMB_VIDEO_LIMIT');
    await expect(world.send(world.input({ forUserId: world.friend }))).rejects.toMatchObject(limit);
    await expect(world.send(world.input())).resolves.toBeTruthy();
  });

  it('a day counts for whoever filmed, and not for the friend', async () => {
    for (let index = 0; index < 20; index += 1) {
      await add({ userId: world.friend, filmedById: world.filmer, climbUuid: `today-${index}` });
    }
    await expect(world.send(world.input())).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_LIMIT'));
    await expect(world.send(world.input(), world.friendCtx)).resolves.toBeTruthy();
    // They were filmed long ago, and got their yes today.
    await db.update(videos).set({ createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) });
    await expect(world.send(world.input())).resolves.toBeTruthy();
  });
});

describe('the friends to pick from', () => {
  const ask = async (
    args: object = {},
    ctx: Parameters<typeof climbVideoQueries.climbVideoFriends>[2] = world.climber,
  ) => {
    const { climbers, hasMore } = await climbVideoQueries.climbVideoFriends(null, args, ctx);
    return { names: climbers.map(({ displayName }) => displayName), hasMore };
  };

  it('are those who follow each other, the ones they filmed last first', async () => {
    const { filmer, people } = world;
    await db.insert(userFollows).values([
      { followerId: filmer, followingId: people.insider },
      { followerId: filmer, followingId: people.setter },
      { followerId: people.setter, followingId: filmer },
      { followerId: filmer, followingId: people.stranger },
    ]);
    await db.insert(userProfiles).values({ userId: people.setter, displayName: 'Ann 100%' });
    await expect(ask()).resolves.toEqual({ names: ['Ann 100%', 'follower', 'insider'], hasMore: false });
    await world.addVideo({ forUserId: people.insider, awaitingSince: new Date() });
    await expect(ask()).resolves.toMatchObject({ names: ['insider', 'Ann 100%', 'follower'] });
    await expect(ask({ limit: 1, offset: 1 })).resolves.toEqual({ names: ['Ann 100%'], hasMore: true });
    await expect(ask({ search: '0%' })).resolves.toMatchObject({ names: ['Ann 100%'] });
    await expect(ask({ search: '_' })).resolves.toMatchObject({ names: [] });
    await db.insert(schema.userBlocks).values({ blockerId: people.setter, blockedId: filmer });
    await expect(ask()).resolves.toMatchObject({ names: ['insider', 'follower'] });
  });

  it('are nobody’s while signed out or while posting is off', async () => {
    await expect(ask({}, signedOut())).resolves.toEqual({ names: [], hasMore: false });
    vi.spyOn(postingSwitch, 'isOnFor').mockResolvedValue(false);
    await expect(ask()).resolves.toEqual({ names: [], hasMore: false });
  });
});

it('the account of the friend goes while it uploads: it is let go of, and never becomes public', async () => {
  const input = world.input({ forUserId: world.friend });
  await world.send(input);
  await db.delete(users).where(eq(users.id, world.friend));
  await world.finish(input.id);
  expect(await world.row(input.id)).toBeUndefined();
  await expect(world.send(input)).resolves.toMatchObject({ state: 'REMOVED' });
  await expect(climbVideoQueries.climbVideo(null, { id: input.id }, viewer(world.filmer))).resolves.toBeNull();
});
