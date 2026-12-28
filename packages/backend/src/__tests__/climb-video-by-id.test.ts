import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { climbVideoWorld, signedOut, switchVideosOn, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';

type Person = keyof ClimbVideoWorld['people'];
let world: ClimbVideoWorld;
let on: { boardName: string; climbUuid: string };
const workerCalls = vi.fn();

const watcher = () => viewer(world.people.stranger);
const climber = () => viewer(world.people.owner);
const single = (id: string, ctx: ConnectionContext = watcher()) => climbVideoQueries.climbVideo(null, { id }, ctx);
const batch = (ids: string[], ctx: ConnectionContext = watcher()) =>
  climbVideoQueries.climbVideoPlaybacks(null, { ids }, ctx);
const playback = (id: string, ctx: ConnectionContext = watcher()) =>
  climbVideoQueries.climbVideoPlayback(null, { id }, ctx);
const idsOf = (list: { id: string }[]) => list.map(({ id }) => id);
const tooMany = { extensions: { code: 'RATE_LIMITED' } };

beforeEach(async () => {
  await db.delete(schema.hostedBetaVideos);
  world = await climbVideoWorld();
  on = await world.addClimb();
  switchVideosOn();
  workerCalls.mockReset();
  vi.stubGlobal('fetch', workerCalls);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// Who gets to see which video, for each of these ways, is in climb-video-viewers.test.ts.
describe('one video by its id', () => {
  it('is what the lists give, in the same few queries', async () => {
    const id = await world.addVideo(on);
    await world.addVideo(on);
    const failed = await world.addVideo(on, { status: 'FAILED', failureReason: 'TOO_LONG' });
    for (const ctx of [watcher(), climber()]) {
      const list = await climbVideoQueries.climbVideos(null, on, ctx);
      const select = vi.spyOn(db, 'select');
      await expect(single(id, ctx)).resolves.toEqual(list.find((video) => video.id === id));
      expect(select).toHaveBeenCalledTimes(7);
      select.mockRestore();
    }
    // Signed out there is no video, and no query is made to say so.
    const select = vi.spyOn(db, 'select');
    await expect(single(id, signedOut())).resolves.toBeNull();
    expect(select).not.toHaveBeenCalled();
    select.mockRestore();
    await expect(single(failed, climber())).resolves.toMatchObject({ id: failed, state: 'FAILED', posterUrl: null });
    await expect(single(failed)).resolves.toBeNull();
    expect(workerCalls).not.toHaveBeenCalled();
  });

  it('tells its climber that it is taken down, and nobody else that it is there', async () => {
    const takenDownAt = new Date();
    const change = { hiddenAt: takenDownAt, takenDownAt, hiddenReason: 'ABUSE' } as const;
    const id = await world.addVideo(on, change);
    await expect(single(id, climber())).resolves.toMatchObject({ id, isMine: true, removedReason: 'ABUSE' });
    await expect(single(id)).resolves.toBeNull();
  });

  it('is the same null for an id that is unknown, or no id at all', async () => {
    const id = await world.addVideo(on);
    for (const unknown of [randomUUID(), id.toUpperCase(), id + ' ', '', 'x\0', "' OR true --"]) {
      await expect(single(unknown)).resolves.toBeNull();
    }
  });

  it('counts with the lists, 300 a minute', async () => {
    const id = await world.addVideo(on);
    await Promise.all(Array.from({ length: 299 }, () => single(id, watcher())));
    await expect(climbVideoQueries.climbVideos(null, on, watcher())).resolves.toHaveLength(1);
    await expect(single(id, watcher())).rejects.toMatchObject(tooMany);
  });
});

describe('links to several videos', () => {
  it('are those of one video, in the order asked for, in one query', async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, () => world.addVideo(on)));
    const asked = [...ids].sort().reverse();
    const select = vi.spyOn(db, 'select');
    const links = await batch(asked);
    expect(select).toHaveBeenCalledOnce();
    expect(links).toEqual(await Promise.all(asked.map(async (id) => ({ id, playback: await playback(id) }))));
    expect(new Set(links.map(({ playback: { hlsUrl } }) => hlsUrl)).size).toBe(10);
    expect(workerCalls).not.toHaveBeenCalled();
  });

  it('are for ten videos at most, and one that is asked for twice counts twice', async () => {
    const id = await world.addVideo(on);
    await expect(batch(Array.from({ length: 10 }, () => id))).resolves.toHaveLength(1);
    const select = vi.spyOn(db, 'select');
    await expect(batch(Array.from({ length: 11 }, () => id))).rejects.toThrow('At most 10 videos at once');
    expect(select).not.toHaveBeenCalled();
    await expect(batch([])).resolves.toEqual([]);
  });

  it('come for the rest when one id is unknown or no id at all', async () => {
    const id = await world.addVideo(on);
    const other = await world.addVideo(on);
    const mixed = [randomUUID(), id, 'x\0', '', id.toUpperCase(), other];
    await expect(batch(mixed).then(idsOf)).resolves.toEqual([id, other]);
    await expect(batch(['nothing', randomUUID()])).resolves.toEqual([]);
  });

  it('are only for the videos in it that this person may watch', async () => {
    const { people } = world;
    await db.insert(schema.userProfiles).values({ userId: people.setter, isPrivate: true });
    await db.insert(schema.userFollows).values({ followerId: people.insider, followingId: people.setter });
    await db.insert(schema.userBlocks).values([
      { blockerId: people.pending, blockedId: people.stranger },
      { blockerId: people.follower, blockedId: people.pending },
    ]);
    const now = new Date();
    const ids = {
      open: await world.addVideo(on),
      ofPrivateAccount: await world.addVideo(on, { userId: people.setter }),
      onPrivateWall: await world.addVideo(await world.addClimb(world.onWall), { userId: people.member }),
      ofPending: await world.addVideo(on, { userId: people.pending }),
      hidden: await world.addVideo(on, { hiddenAt: now }),
      takenDown: await world.addVideo(on, { hiddenAt: now, takenDownAt: now }),
      onDraft: await world.addVideo(await world.addClimb({ isDraft: true })),
      onHiddenClimb: await world.addVideo(await world.addClimb({ isHidden: true })),
      unfinished: await world.addVideo(on, { status: 'PROCESSING', generation: null }),
      unknown: randomUUID(),
    };
    const names = Object.keys(ids) as (keyof typeof ids)[];
    const watchedBy = async (ctx: ConnectionContext) => {
      const links = await batch(Object.values(ids), ctx);
      expect(links.every((link) => link.playback.hlsUrl.includes(link.id))).toBe(true);
      return names.filter((name) => idsOf(links).includes(ids[name]));
    };
    await expect(watchedBy(signedOut())).resolves.toEqual([]);
    await expect(playback(ids.open, signedOut())).rejects.toMatchObject({
      message: 'Video unavailable',
      extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' },
    });
    const expected: Record<Person, (keyof typeof ids)[]> = {
      // Blocked by `pending`, and `follower` blocked them.
      stranger: ['open'],
      follower: ['open'],
      pending: ['open', 'ofPending'],
      member: ['open', 'onPrivateWall', 'ofPending'],
      insider: ['open', 'ofPrivateAccount', 'onPrivateWall', 'ofPending'],
      setter: ['open', 'ofPrivateAccount', 'onPrivateWall', 'ofPending'],
      owner: ['open', 'ofPending', 'hidden', 'takenDown', 'onDraft', 'onHiddenClimb'],
    };
    for (const person of Object.keys(people) as Person[]) {
      expect({ [person]: await watchedBy(viewer(people[person])) }).toEqual({ [person]: expected[person] });
    }
  });

  it('are of the kind for its climber when the video is taken down', async () => {
    const id = await world.addVideo(on, { hiddenAt: new Date() });
    const [{ playback: links }] = await batch([id], climber());
    expect(new URL(links.hlsUrl).pathname.split('/')[1]).toBe('review');
    expect(links).toEqual(await playback(id, climber()));
  });

  it('count with the links to one video, 120 a minute, as one however many it asks for', async () => {
    const ids = [await world.addVideo(on), await world.addVideo(on)];
    await Promise.all(Array.from({ length: 119 }, () => batch(ids, watcher())));
    await expect(playback(ids[0], watcher())).resolves.toBeDefined();
    const select = vi.spyOn(db, 'select');
    await expect(batch(ids, watcher())).rejects.toMatchObject(tooMany);
    await expect(playback(ids[0], watcher())).rejects.toMatchObject(tooMany);
    expect(select).not.toHaveBeenCalled();
  });
});

describe('somebody else’s account id without a session', () => {
  it('opens nothing that only that account may see', async () => {
    const id = await world.addVideo(on, { hiddenAt: new Date() });
    const claimed = { ...climber(), isAuthenticated: false };
    await expect(single(id, claimed)).resolves.toBeNull();
    await expect(batch([id], claimed)).resolves.toEqual([]);
  });
});

describe('without a good key for the links', () => {
  it('there is no video and there are no links, also for its climber', async () => {
    const id = await world.addVideo(on);
    vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', '');
    for (const ctx of [watcher(), climber()]) {
      await expect(single(id, ctx)).resolves.toBeNull();
      await expect(batch([id], ctx)).resolves.toEqual([]);
    }
  });
});
