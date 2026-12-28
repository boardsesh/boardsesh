import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { canSignPlayback, signPlayback } from '../services/hosted-beta/playback-links';
import { climbVideoLogs } from './helpers/climb-video-logs';
import {
  climbVideoWorld,
  signedOut,
  switchVideosOn,
  videoOrigin,
  viewer,
  type ClimbVideoWorld,
} from './helpers/climb-video-world';

const videos = schema.hostedBetaVideos;
type Target = { boardName: string; climbUuid: string };
let world: ClimbVideoWorld;
let on: Target;
const workerCalls = vi.fn();

const watcher = () => viewer(world.people.stranger);
const climber = () => viewer(world.people.owner);
const onClimb = (ctx: ConnectionContext = watcher()) => climbVideoQueries.climbVideos(null, on, ctx);
const onProfile = (page: { limit?: number | null; offset?: number | null } = {}, ctx: ConnectionContext = watcher()) =>
  climbVideoQueries.userVideos(null, { userId: world.people.owner, ...page }, ctx);
const playback = (id: string, ctx = watcher()) => climbVideoQueries.climbVideoPlayback(null, { id }, ctx);
const unavailable = { message: 'Video unavailable', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } };
const idsOf = (list: { id: string }[]) => list.map(({ id }) => id);
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

beforeEach(async () => {
  await db.delete(videos);
  world = await climbVideoWorld();
  on = await world.addClimb();
  switchVideosOn();
  workerCalls.mockReset();
  vi.stubGlobal('fetch', workerCalls);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a list of climb videos', () => {
  it('gives everything a row on the screen needs', async () => {
    const { owner } = world.people;
    await db
      .insert(schema.userProfiles)
      .values({ userId: owner, displayName: 'Ada', avatarUrl: 'https://a.example/a' });
    await db
      .insert(schema.boardClimbStats)
      .values({ boardType: 'kilter', climbUuid: on.climbUuid, angle: 40, displayDifficulty: 20.4 });
    const postedAt = daysAgo(1);
    const id = await world.addVideo(on, { postedAt, isMirror: true });
    const [video] = await onClimb();
    expect(video).toEqual({
      ...on,
      id,
      climbName: 'Climb ' + on.climbUuid,
      layoutId: 1,
      difficulty: '6c/V5',
      angle: 40,
      isMirror: true,
      state: 'READY',
      failure: null,
      isMine: false,
      climber: { id: owner, displayName: 'Ada', avatarUrl: 'https://a.example/a' },
      postedAt: postedAt.toISOString(),
      durationMs: 9000,
      width: 1080,
      height: 1920,
      hasAudio: true,
      posterUrl: expect.stringMatching(/\/play\/.*\/poster-small\.jpg$/),
      board: null,
      namesLostBoard: false,
      likeCount: 0,
      viewerLiked: false,
      commentCount: 0,
      logUuid: null,
      linksElsewhere: [],
      removedReason: null,
      removedUntil: null,
      appeal: null,
    });
    await expect(onProfile()).resolves.toEqual([video]);
    await expect(onClimb(climber())).resolves.toEqual([{ ...video, isMine: true }]);
  });

  it('keeps the name, the layout and the grade of a climb from a climber who lost the wall', async () => {
    const onWall = await world.addClimb(world.onWall);
    await db
      .insert(schema.boardClimbStats)
      .values({ boardType: 'spray', climbUuid: onWall.climbUuid, angle: 40, displayDifficulty: 20 });
    await world.addVideo(onWall);
    const named = { climbName: 'Climb ' + onWall.climbUuid, layoutId: world.onWall.layoutId, difficulty: '6c/V5' };
    await expect(onProfile({}, viewer(world.people.member))).resolves.toMatchObject([named]);
    const unnamed = { climbName: null, layoutId: null, difficulty: null };
    await expect(onProfile({}, climber())).resolves.toMatchObject([unnamed]);
    await world.letOnWall([world.people.owner]);
    await expect(onProfile({}, climber())).resolves.toMatchObject([named]);
  });

  it('starts with the climber’s own that are not ready, then the newest, for them alone', async () => {
    const old = await world.addVideo(on, { postedAt: daysAgo(9) });
    const recent = await world.addVideo(on, { postedAt: daysAgo(1) });
    const waiting = { generation: null, width: null, height: null, durationMs: null, hasAudio: null };
    const failure = { status: 'FAILED', failureReason: 'TOO_LONG' } as const;
    const failed = await world.addVideo(on, { ...waiting, ...failure, postedAt: daysAgo(20) });
    const sending = await world.addVideo(on, { ...waiting, status: 'UPLOADING', postedAt: daysAgo(10) });
    const theirs = await world.addVideo(on, { userId: world.people.setter, postedAt: daysAgo(5) });

    const own = await onClimb(climber());
    expect(idsOf(own)).toEqual([sending, failed, recent, theirs, old]);
    expect(own.map(({ state, failure: reason }) => [state, reason])).toEqual([
      ['UPLOADING', null],
      ['FAILED', 'TOO_LONG'],
      ['READY', null],
      ['READY', null],
      ['READY', null],
    ]);
    expect(idsOf(await onClimb())).toEqual([recent, theirs, old]);
    expect(idsOf(await onProfile({}, climber()))).toEqual([sending, failed, recent, old]);
  });

  it('pages through videos from the same moment without a gap or a repeat', async () => {
    const postedAt = daysAgo(1);
    const ids = await Promise.all(Array.from({ length: 7 }, () => world.addVideo(on, { postedAt })));
    const pages = await Promise.all([0, 3, 6].map((offset) => onProfile({ limit: 3, offset })));
    expect(pages.map((page) => page.length)).toEqual([3, 3, 1]);
    // The order has to be one that Postgres can't change between two pages.
    expect(idsOf(pages.flat())).toEqual([...ids].sort().reverse());
  });

  it('has a limit, whatever is asked', async () => {
    const [row] = await db
      .select()
      .from(videos)
      .where(inArray(videos.id, [await world.addVideo(on)]));
    await db.insert(videos).values(Array.from({ length: 101 }, () => ({ ...row, id: randomUUID() })));
    const lengths = await Promise.all(
      [onClimb(), onProfile(), onProfile({ limit: 1000, offset: -5 }), onProfile({ limit: 0 })].map(
        async (list) => (await list).length,
      ),
    );
    expect(lengths).toEqual([50, 50, 100, 1]);
  });

  it('takes the same few queries however many videos there are, and never asks the Worker', async () => {
    await Promise.all(Array.from({ length: 12 }, () => world.addVideo(on)));
    const select = vi.spyOn(db, 'select');
    await expect(onClimb()).resolves.toHaveLength(12);
    // The videos, the logs they are on, the links they stand in for, the likes and the comments. Two more only build the
    // condition inside the comments.
    expect(select).toHaveBeenCalledTimes(7);
    await expect(onProfile()).resolves.toHaveLength(12);
    expect(select).toHaveBeenCalledTimes(14);
    // With all of them on logs it is a few more, and still nothing for each video.
    const { addLog } = climbVideoLogs(world);
    await db.update(videos).set({ tickUuid: await addLog(on) });
    select.mockClear();
    await expect(onClimb()).resolves.toMatchObject(Array.from({ length: 12 }, () => ({ logUuid: expect.any(String) })));
    expect(select).toHaveBeenCalledTimes(10);
    expect(workerCalls).not.toHaveBeenCalled();
  });

  it('answers one climber 300 times a minute, both lists together', async () => {
    await world.addVideo(on);
    const lists = await Promise.all(
      Array.from({ length: 150 }, () => [onClimb(watcher()), onProfile({}, watcher())]).flat(),
    );
    expect(lists.every((list) => list.length === 1)).toBe(true);
    const select = vi.spyOn(db, 'select');
    const tooMany = { extensions: { code: 'RATE_LIMITED' } };
    await expect(onClimb(watcher())).rejects.toMatchObject(tooMany);
    await expect(onProfile({}, watcher())).rejects.toMatchObject(tooMany);
    expect(select).not.toHaveBeenCalled();
    await expect(onClimb(viewer(world.people.member))).resolves.toHaveLength(1);
  });

  it('gives somebody who is signed out nothing, before it counts them', async () => {
    await world.addVideo(on);
    const gym = { ...signedOut(), clientIp: '203.0.113.90' };
    const select = vi.spyOn(db, 'select');
    for (let asked = 0; asked < 301; asked++) {
      await expect(onClimb(gym)).resolves.toEqual([]);
    }
    await expect(onProfile({}, gym)).resolves.toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });
});

describe('a playback link', () => {
  const parts = (link: string) => new URL(link).pathname.split('/').slice(1);

  it('opens the files of one video for one to two hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T10:20:00Z') });
    const id = await world.addVideo(on);
    const links = await playback(id);
    expect(links.expiresAt).toBe('2026-12-24T12:00:00.000Z');
    const [role, video, generation, expires, signature, file] = parts(links.hlsUrl);
    expect({ role, video, expires, file }).toEqual({
      role: 'play',
      video: id,
      expires: String(Date.parse(links.expiresAt)),
      file: 'master.m3u8',
    });
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    const directory = [videoOrigin, role, video, generation, expires, signature].join('/');
    expect(links).toEqual({
      hlsUrl: directory + '/master.m3u8',
      mp4Url: directory + '/video-1080.mp4',
      posterUrl: directory + '/poster.jpg',
      expiresAt: links.expiresAt,
    });
    expect(await onClimb()).toMatchObject([{ posterUrl: directory + '/poster-small.jpg' }]);
    expect(workerCalls).not.toHaveBeenCalled();

    // The same link until the hour is over, so nobody loads the covers twice.
    vi.setSystemTime(new Date('2026-12-24T11:00:00Z'));
    await expect(playback(id)).resolves.toEqual(links);
    vi.setSystemTime(new Date('2026-12-24T11:00:00.001Z'));
    await expect(playback(id)).resolves.toMatchObject({ expiresAt: '2026-12-24T13:00:00.000Z' });
  });

  it.each([
    [1080, 1920, 'video-1080.mp4'],
    [1920, 1080, 'video-1080.mp4'],
    [722, 1284, 'video-1080.mp4'],
    [720, 1280, 'video-720.mp4'],
    [1920, 720, 'video-720.mp4'],
    [480, 640, 'video-720.mp4'],
  ])('points %i x %i at %s, which the encoder made', async (width, height, file) => {
    const { mp4Url } = await playback(await world.addVideo(on, { width, height }));
    expect(parts(mp4Url).at(-1)).toBe(file);
  });

  it('is a different kind for a video that is taken down, which only its climber gets', async () => {
    const id = await world.addVideo(on, { hiddenAt: new Date() });
    await expect(playback(id)).rejects.toMatchObject(unavailable);
    const { hlsUrl } = await playback(id, climber());
    expect(parts(hlsUrl)[0]).toBe('review');
    const [mine] = await onClimb(climber());
    expect(parts(mine.posterUrl!)[0]).toBe('review');
  });

  it('refuses to sign for a video without its files', () => {
    const complete = { id: randomUUID(), generation: randomUUID(), width: 720, height: 1280, hiddenAt: null };
    expect(signPlayback(complete).hlsUrl).toContain(complete.id);
    for (const missing of [{ generation: null }, { width: null }, { height: null }]) {
      expect(() => signPlayback({ ...complete, ...missing })).toThrow('Nothing to sign');
    }
  });

  it('says the same about an id that is wrong, unknown or not a UUID', async () => {
    await expect(playback(randomUUID())).rejects.toMatchObject(unavailable);
    await expect(playback('../../' + randomUUID())).rejects.toThrow();
  });
});

// The switches themselves are in climb-video-switches.test.ts.
describe('without a good key for the links', () => {
  it.each([undefined, '', ' '.repeat(40), 'k'.repeat(31)])('nobody can watch, with %j', async (key) => {
    const id = await world.addVideo(on);
    await expect(onClimb()).resolves.toHaveLength(1);
    vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', key);
    expect(canSignPlayback()).toBe(false);
    for (const ctx of [watcher(), climber()]) {
      const access = await climbVideoQueries.climbVideoAccess(null, {}, ctx);
      expect(access).toMatchObject({ canPost: true, canWatch: false });
      await expect(onClimb(ctx)).resolves.toEqual([]);
      await expect(onProfile({}, ctx)).resolves.toEqual([]);
      await expect(playback(id, ctx)).rejects.toMatchObject(unavailable);
    }
  });
});
