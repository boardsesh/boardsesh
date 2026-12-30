import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoCount } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { climbVideoLogs } from './helpers/climb-video-logs';
import { ago, climbVideoWatchWorld, type ClimbVideoWatchWorld } from './helpers/climb-video-watch-world';
import { signedOut, viewer } from './helpers/climb-video-world';

type Asked = { boardName: string; climbUuid: string; since?: string | null };
let world: ClimbVideoWatchWorld;
let on: Asked;

beforeEach(async () => {
  world = await climbVideoWatchWorld();
  ({ on } = world);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const me = () => viewer(world.watcher);
const ask = (climbs: Asked[], ctx: ConnectionContext = me()): Promise<ClimbVideoCount[]> =>
  climbVideoQueries.climbVideoCounts(null, { climbs }, ctx);
const numbers = ({ count, unwatchedCount, newSinceCount }: ClimbVideoCount) => [count, unwatchedCount, newSinceCount];
const countOn = async (climb: Asked, ctx?: ConnectionContext) => (await ask([climb], ctx))[0].count;
const idsOf = ({ videos }: ClimbVideoCount) => videos.map(({ id }) => id);
const watched = (videoId: string, userId = world.watcher) =>
  db
    .insert(schema.climbVideoWatches)
    .values({ userId, videoId, firstWatchedAt: new Date(), lastWatchedAt: new Date() });
const merge = (aliasUuid: string, canonicalUuid: string) =>
  db.insert(schema.boardClimbAliases).values({ boardType: 'kilter', aliasUuid, canonicalUuid, source: 'test' });

describe('the counts', () => {
  it('come per climb, in the order asked for, with zeros for a climb without videos', async () => {
    const [one, none, many] = [await world.addClimb(), await world.addClimb(), await world.addClimb()];
    const single = await world.addVideo({}, one);
    const posted: string[] = [];
    for (let nth = 0; nth < 4; nth++) {
      posted.push(await world.addVideo({ postedAt: ago(nth) }, many));
    }
    // On a climb that nobody asked for, and the uuid of another board type.
    await world.addVideo();
    const answer = await ask([many, none, one, { ...one, boardName: 'tension' }]);
    expect(answer.map(({ boardName, climbUuid }) => [boardName, climbUuid])).toEqual([
      ['kilter', many.climbUuid],
      ['kilter', none.climbUuid],
      ['kilter', one.climbUuid],
      ['tension', one.climbUuid],
    ]);
    expect(answer.map(numbers)).toEqual([
      [4, 4, 4],
      [0, 0, 0],
      [1, 1, 1],
      [0, 0, 0],
    ]);
    expect(answer.map(idsOf)).toEqual([posted.slice(0, 3), [], [single], []]);
    expect(answer.map(({ newest }) => newest?.id ?? null)).toEqual([posted[0], null, single, null]);
  });

  it('answers twice for a climb that is there twice', async () => {
    const id = await world.addVideo({ postedAt: ago(5) });
    const answer = await ask([on, { ...on, since: ago(1).toISOString() }]);
    expect(answer.map(numbers)).toEqual([
      [1, 1, 1],
      [1, 1, 0],
    ]);
    expect(answer.map(idsOf)).toEqual([[id], [id]]);
  });

  it('gives each video as the lists give it', async () => {
    const id = await world.addVideo();
    const [{ newest, videos }] = await ask([on]);
    expect(videos).toEqual([await climbVideoQueries.climbVideo(null, { id }, me())]);
    expect(newest).toEqual(videos[0]);
    expect(newest?.posterUrl).toContain(id);
  });

  it('counts from since, and not what was posted at that very moment', async () => {
    const since = ago(60);
    await world.addVideo({ postedAt: new Date(since.getTime() - 1) });
    await world.addVideo({ postedAt: since });
    await world.addVideo({ postedAt: new Date(since.getTime() + 1) });
    const at = since.toISOString();
    // The same moment on a clock two hours ahead.
    const elsewhere = new Date(since.getTime() + 2 * 3_600_000).toISOString().replace('Z', '+02:00');
    const answer = await ask([{ ...on, since: at }, { ...on, since: elsewhere }, { ...on, since: null }, on]);
    expect(answer.map(numbers)).toEqual([
      [3, 3, 1],
      [3, 3, 1],
      [3, 3, 3],
      [3, 3, 3],
    ]);
  });

  it('knows what this climber watched, and nobody else', async () => {
    const [seen, other] = [await world.addVideo(), await world.addVideo()];
    await watched(seen);
    await watched(other, world.people.insider);
    await expect(ask([on]).then(([counts]) => numbers(counts))).resolves.toEqual([2, 1, 2]);
    await expect(ask([on], signedOut()).then(([counts]) => numbers(counts))).resolves.toEqual([2, 2, 2]);
    // A claimed id counts for nothing without a session.
    const claimed = { ...me(), isAuthenticated: false };
    await expect(ask([on], claimed).then(([counts]) => numbers(counts))).resolves.toEqual([2, 2, 2]);
  });

  it('puts what they did not watch first, and is newest first for everybody else', async () => {
    const posted: string[] = [];
    for (let nth = 0; nth < 5; nth++) {
      posted.push(await world.addVideo({ postedAt: ago(nth) }));
    }
    const [first, second, third, fourth, fifth] = posted;
    for (const id of [first, second, fourth]) {
      await watched(id);
    }
    const [counts] = await ask([on]);
    expect([numbers(counts), idsOf(counts), counts.newest?.id]).toEqual([[5, 2, 5], [third, fifth, first], third]);
    const [forNobody] = await ask([on], signedOut());
    expect(idsOf(forNobody)).toEqual([first, second, third]);
    await world.turn(false);
    await watched(first);
    const [withoutHistory] = await ask([on]);
    expect([idsOf(withoutHistory), withoutHistory.newest?.id]).toEqual([[first, second, third], first]);
  });

  it('counts nothing as watched with the history off, also not a row that is left', async () => {
    const id = await world.addVideo();
    await watched(id);
    const unwatched = async () => (await ask([on]))[0].unwatchedCount;
    await expect(unwatched()).resolves.toBe(0);
    await world.turn(false);
    await watched(id);
    await expect(unwatched()).resolves.toBe(1);
    await db.update(schema.climbVideoWatchSettings).set({ keepsHistory: true });
    await expect(unwatched()).resolves.toBe(0);
  });

  it('finds the videos of a merged climb under each of its uuids', async () => {
    // The first became the second, and the second became the climb with the video.
    const [first, second] = [randomUUID(), await world.addClimb()];
    const id = await world.addVideo();
    await merge(first, second.climbUuid);
    await merge(second.climbUuid, on.climbUuid);
    const older = { ...on, climbUuid: first };
    const answer = await ask([older, second, on, { ...older, boardName: 'tension' }]);
    expect(answer.map(({ climbUuid }) => climbUuid)).toEqual([first, second.climbUuid, on.climbUuid, first]);
    expect(answer.map(idsOf)).toEqual([[id], [id], [id], []]);
    expect(answer.map(({ count }) => count)).toEqual([1, 1, 1, 0]);
    // Whatever they asked with, the video says which climb to open.
    const opened = answer.slice(0, 3).flatMap(({ videos }) => videos.map(({ climbUuid }) => climbUuid));
    expect(opened).toEqual([on.climbUuid, on.climbUuid, on.climbUuid]);
    await expect(climbVideoQueries.climbVideos(null, { ...on, climbUuid: opened[0] }, me())).resolves.toHaveLength(1);
  });
});

describe('who gets to see what', () => {
  it('leaves out their own videos, and gives them to others', async () => {
    await world.addVideo({ userId: world.watcher });
    const theirs = await world.addVideo();
    const [counts] = await ask([on]);
    expect([counts.count, idsOf(counts)]).toEqual([1, [theirs]]);
    await expect(countOn(on, viewer(world.people.insider))).resolves.toBe(2);
    await expect(countOn(on, signedOut())).resolves.toBe(2);
  });

  it('leaves out everything this climber may not watch, from every number', async () => {
    const { setter, pending, member } = world.people;
    const now = new Date();
    await db.insert(schema.userProfiles).values({ userId: setter, isPrivate: true });
    await db.insert(schema.userBlocks).values([
      { blockerId: pending, blockedId: world.watcher },
      { blockerId: world.watcher, blockedId: member },
    ]);
    const reported = await world.addVideo();
    await world.report(reported, 'NOT_THE_CLIMB', me());
    const changes: Parameters<typeof world.addVideo>[0][] = [
      { userId: setter },
      { userId: pending },
      { userId: member },
      { hiddenAt: now },
      { hiddenAt: now, takenDownAt: now },
      { status: 'PROCESSING', generation: null },
      { status: 'FAILED', failureReason: 'TOO_LONG' },
      { postedAt: null },
      { userId: null },
      { awaitingSince: now, forUserId: world.watcher },
    ];
    for (const change of changes) {
      await world.addVideo(change);
    }
    const closed = await Promise.all([{ isHidden: true }, { isDraft: true }, { isListed: false }].map(world.addClimb));
    for (const climb of closed) {
      await world.addVideo({}, climb);
    }
    const answer = await ask([on, ...closed]);
    expect(answer.map(numbers)).toEqual(answer.map(() => [0, 0, 0]));
    expect(answer.flatMap(({ videos, newest }) => [...videos, newest])).toEqual(answer.map(() => null));
    // Signed out there is no block and no report of theirs.
    await expect(countOn(on, signedOut())).resolves.toBe(3);
    await db.insert(schema.userFollows).values({ followerId: world.watcher, followingId: setter });
    await expect(countOn(on)).resolves.toBe(1);
  });

  it('counts videos on a private wall only for who can see the wall', async () => {
    const onWall = await world.addClimb(world.onWall);
    await world.addVideo({}, onWall);
    await expect(countOn(onWall, viewer(world.people.member))).resolves.toBe(1);
    await expect(countOn(onWall)).resolves.toBe(0);
    await expect(countOn(onWall, signedOut())).resolves.toBe(0);
  });

  it('counts for each viewer what climbVideos gives them, whoever the log is for', async () => {
    const { addLog, setAudience } = climbVideoLogs(world);
    const tickUuid = await addLog(on);
    await world.addVideo({ tickUuid });
    const viewers = [me(), viewer(world.people.follower), viewer(world.people.pending), signedOut()];
    const expected = [
      ['public', [1, 1, 1, 1]],
      ['followers', [0, 1, 0, 0]],
      ['only_me', [0, 0, 0, 0]],
    ] as const;
    for (const [audience, counts] of expected) {
      await setAudience(tickUuid, audience);
      await expect(Promise.all(viewers.map((ctx) => countOn(on, ctx)))).resolves.toEqual(counts);
      const lists = await Promise.all(viewers.map((ctx) => climbVideoQueries.climbVideos(null, on, ctx)));
      expect(lists.map(({ length }) => length)).toEqual(counts);
    }
    // A log that isn't there keeps the video for its climber.
    await world.addVideo({ tickUuid: randomUUID() });
    await expect(countOn(on)).resolves.toBe(0);
  });

  it('gives zeros while watching is switched off, without a query', async () => {
    await world.addVideo();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching=false');
    const select = vi.spyOn(db, 'select');
    const nothing = { ...on, count: 0, unwatchedCount: 0, newSinceCount: 0, newest: null, videos: [] };
    await expect(ask([on])).resolves.toEqual([nothing]);
    await expect(ask([on], signedOut())).resolves.toEqual([nothing]);
    expect(select).not.toHaveBeenCalled();
  });
});

describe('what may be asked', () => {
  it('takes 20 climbs, and refuses more, an unknown board and a time without a zone', async () => {
    await expect(ask([])).resolves.toEqual([]);
    await expect(ask(Array.from({ length: 20 }, () => on))).resolves.toHaveLength(20);
    await expect(ask(Array.from({ length: 21 }, () => on))).rejects.toThrow('At most 20 climbs at once');
    await expect(ask([{ ...on, boardName: 'nothing' }])).rejects.toThrow();
    await expect(ask([{ ...on, since: '2026-12-01 10:00:00' }])).rejects.toThrow();
  });

  it('takes any offset, and refuses a time that is not one before it asks the database', async () => {
    // Ten in the morning there is still two in the afternoon the day before in UTC.
    await world.addVideo({ postedAt: new Date('2026-11-30T15:00:00Z') });
    const newSince = async (since: string) => (await ask([{ ...on, since }]))[0].newSinceCount;
    await expect(newSince('2026-12-01T10:00:00+20:00')).resolves.toBe(1);
    await expect(newSince('2026-12-01T10:00:00+18:00')).resolves.toBe(0);
    await expect(newSince('0001-01-01T00:00:00Z')).resolves.toBe(1);
    await expect(newSince('9999-12-31T23:59:59Z')).resolves.toBe(0);
    const select = vi.spyOn(db, 'select');
    const times = [
      '0000-01-01T00:00:00Z',
      '0001-01-01T00:00:00+05:00',
      '9999-12-31T23:59:59-05:00',
      '2026-02-30T00:00:00Z',
    ];
    for (const since of times) {
      await expect(ask([on, { ...on, since }])).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    }
    expect(select).not.toHaveBeenCalled();
  });

  it('asks as many queries for twenty climbs as for one', async () => {
    const climbs = await Promise.all(Array.from({ length: 20 }, () => world.addClimb()));
    for (const climb of climbs) {
      await world.addVideo({}, climb);
    }
    const select = vi.spyOn(db, 'select');
    const execute = vi.spyOn(db, 'execute');
    const queriesFor = async (asked: Asked[]) => {
      select.mockClear();
      execute.mockClear();
      const answer = await ask(asked);
      expect(answer.map(({ count }) => count)).toEqual(asked.map(() => 1));
      return select.mock.calls.length + execute.mock.calls.length;
    };
    const forOne = await queriesFor(climbs.slice(0, 1));
    expect(forOne).toBeGreaterThan(0);
    await expect(queriesFor(climbs)).resolves.toBe(forOne);
  });

  it('answers 120 times a minute', async () => {
    const gym = { ...signedOut(), clientIp: '203.0.113.94' };
    for (let nth = 0; nth < 120; nth++) {
      await ask([], gym);
    }
    await expect(ask([], gym)).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
  });
});
