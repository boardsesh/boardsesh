import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { MOST_REPLAYS, MOST_WATCHED_MS } from '../services/hosted-beta/merge-watches';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { signedOut, viewer } from './helpers/climb-video-world';
import {
  ago,
  climbVideoWatchWorld,
  noDetail,
  someDetail,
  type ClimbVideoWatchWorld,
} from './helpers/climb-video-watch-world';

let world: ClimbVideoWatchWorld;

beforeEach(async () => {
  resetAllRateLimits();
  world = await climbVideoWatchWorld();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('watching a video', () => {
  it('is remembered once per video, with the first and the last time', async () => {
    const { send, look, kept, watcher } = world;
    const [one, other] = [await world.addVideo(), await world.addVideo()];
    await expect(send([look(one, ago(30)), look(other, ago(20))])).resolves.toBe(true);
    const later = ago(10);
    await send([look(one, later)]);
    const rows = await kept();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ userId: watcher, videoId: other, ...noDetail });
    expect(rows[1]).toMatchObject({ videoId: one, lastWatchedAt: later, ...noDetail });
    expect(rows[1].firstWatchedAt.getTime()).toBeLessThan(later.getTime());
  });

  it('does not go back when phones send late, twice, or both at once', async () => {
    const { send, look, keptOf, allowedLongAgo } = world;
    await allowedLongAgo();
    const id = await world.addVideo();
    const [first, last] = [ago(30), ago(10)];
    const late = look(id, last, { furthestMs: 2000, watchedMs: 3000, replays: 1 });
    const early = look(id, first, { furthestMs: 8000, watchedMs: 9000, slowedDown: true });
    await send([late]);
    await send([early]);
    await send([late]);
    const kept = {
      firstWatchedAt: first,
      lastWatchedAt: last,
      furthestMs: 8000,
      watchedMs: 3000,
      replays: 1,
      slowedDown: true,
      openedClimb: false,
      putOnBoard: false,
    };
    expect(await keptOf(id)).toMatchObject(kept);
    await Promise.all([send([early]), send([late]), send([early, late])]);
    expect(await keptOf(id)).toMatchObject(kept);
  });

  it('counts every look when phones send different ones at the same time', async () => {
    const { send, look, keptOf, allowedLongAgo } = world;
    await allowedLongAgo();
    // The first look at a video, five times at once: only one of them can write the row.
    const [one, other] = [await world.addVideo(), await world.addVideo()];
    const looks = [5, 4, 3, 2, 1].map((minutes) => [
      look(one, ago(minutes), { openedClimb: minutes === 5, putOnBoard: minutes === 1 }),
      look(other, ago(minutes), { slowedDown: minutes === 3 }),
    ]);
    await Promise.all(looks.map((both, turn) => send(turn % 2 === 0 ? both : [...both].reverse())));
    expect(await keptOf(one)).toMatchObject({
      firstWatchedAt: new Date(looks[0][0].watchedAt),
      lastWatchedAt: new Date(looks[4][0].watchedAt),
      openedClimb: true,
      putOnBoard: true,
    });
    expect(await keptOf(other)).toMatchObject({ slowedDown: true });
  });

  it('never tells the climber who posted it, or anybody else', async () => {
    const { send, look, kept, people } = world;
    const id = await world.addVideo();
    await send([look(id, ago(5))]);
    await send([look(id, ago(3))], people.insider);
    expect(await kept()).toHaveLength(1);
    expect(await kept(people.owner)).toEqual([]);
    const list = await climbVideoQueries.userVideos(null, { userId: people.owner }, viewer(people.owner));
    expect(JSON.stringify(list)).not.toContain(world.watcher);
  });
});

describe('a video that is not remembered', () => {
  it('is left out without a word, and the rest is saved', async () => {
    const { send, look, kept, people, report, watcher } = world;
    const fine = await world.addVideo();
    const reported = await world.addVideo();
    await report(reported, 'OTHER', viewer(watcher), 'Not a video of this climb');
    const draft = await world.addClimb({ isDraft: true });
    const onWall = await world.addClimb(world.onWall);
    const when = ago(5);
    const notTheirs = [
      reported,
      await world.addVideo({ userId: watcher }),
      await world.addVideo({ hiddenAt: ago(10), hiddenReason: 'OTHER' }),
      await world.addVideo({ status: 'PROCESSING' }),
      await world.addVideo({ postedAt: null }),
      await world.addVideo({ userId: null }),
      await world.addVideo({}, draft),
      await world.addVideo({}, onWall),
      randomUUID(),
    ];
    await expect(send([...notTheirs, fine].map((id) => look(id, when)))).resolves.toBe(true);
    expect((await kept()).map(({ videoId }) => videoId)).toEqual([fine]);
    // Who may see the wall may watch, so theirs is remembered.
    await send([look(notTheirs[7], when)], people.insider);
    expect(await kept(people.insider)).toHaveLength(1);
  });

  it('is one that makes no sense, or is older than we keep', async () => {
    const { send, look, kept } = world;
    const id = await world.addVideo();
    const nonsense = [
      null,
      'a video',
      { id },
      { id: 'not an id', watchedAt: ago(1).toISOString() },
      { id, watchedAt: 'yesterday' },
      look(id, ago(1), { watchedMs: -1 }),
      look(id, ago(1), { replays: 1.5 }),
      look(id, ago(60 * 24 * 181)),
    ];
    await expect(send(nonsense)).resolves.toBe(true);
    await expect(send([])).resolves.toBe(true);
    expect(await kept()).toEqual([]);
  });
});

describe('what a phone may send', () => {
  it('is kept within limits', async () => {
    const { send, look, keptOf, allowedLongAgo } = world;
    await allowedLongAgo();
    const id = await world.addVideo({ durationMs: 9000 });
    const huge = 2_000_000_000;
    // A clock that runs days ahead would make everything after it look old.
    await send([look(id, ago(-60 * 24 * 3), { furthestMs: huge, watchedMs: huge, replays: huge })]);
    const row = await keptOf(id);
    expect(row).toMatchObject({ furthestMs: 9000, watchedMs: MOST_WATCHED_MS, replays: MOST_REPLAYS });
    expect(Math.abs(row.lastWatchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('is fifty at a time, thirty times a minute', async () => {
    const { send, look, kept } = world;
    const id = await world.addVideo();
    const many = (count: number) => Array.from({ length: count }, () => look(id, ago(5)));
    await expect(send(many(51))).rejects.toThrow('At most 50');
    expect(await kept()).toEqual([]);
    await expect(send(many(50))).resolves.toBe(true);
    for (let sent = 2; sent < 30; sent += 1) {
      await send([]);
    }
    await expect(send([])).rejects.toThrow('Rate limit');
  });

  it('needs an account and the switch for watching', async () => {
    const { send, look, kept } = world;
    const watches = [look(await world.addVideo(), ago(5))];
    await expect(climbVideoMutations.saveClimbVideoWatches(null, { watches }, signedOut())).rejects.toThrow(
      'Authentication',
    );
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting');
    await expect(send(watches)).resolves.toBe(true);
    expect(await kept()).toEqual([]);
  });
});

describe('how they watched', () => {
  it('is kept only for a climber who allowed analytics', async () => {
    const { send, look, keptOf, people, allowedLongAgo, answer } = world;
    const id = await world.addVideo();
    const looks = [look(id, ago(5), someDetail)];
    // No answer, and a No, before and after they said it.
    await send(looks);
    await send(looks, people.follower);
    await answer('denied', people.follower);
    await send([...looks, look(id, ago(-1), someDetail)], people.follower);
    for (const userId of [world.watcher, people.follower]) {
      expect(await keptOf(id, userId)).toMatchObject(noDetail);
    }
    await allowedLongAgo(people.insider);
    await send(looks, people.insider);
    expect(await keptOf(id, people.insider)).toMatchObject(someDetail);
  });

  it('goes when they turn analytics off, and only what comes after a new yes counts', async () => {
    const { send, look, keptOf, people, allowedLongAgo, answer } = world;
    const id = await world.addVideo();
    const before = look(id, ago(5), someDetail);
    for (const userId of [world.watcher, people.insider]) {
      await allowedLongAgo(userId);
      await send([before], userId);
    }
    await answer('denied');
    // That they watched it stays. Nobody else loses anything.
    expect(await keptOf(id)).toMatchObject({ lastWatchedAt: new Date(before.watchedAt), ...noDetail });
    expect(await keptOf(id, people.insider)).toMatchObject(someDetail);
    await answer('granted');
    await send([before]);
    expect(await keptOf(id)).toMatchObject(noDetail);
    await send([look(id, ago(-1), { watchedMs: 700 })]);
    expect(await keptOf(id)).toMatchObject({ watchedMs: 700, replays: 0, slowedDown: false });
  });

  it('is gone too when a phone was sending at that very moment', async () => {
    const { send, look, kept, allowedLongAgo, answer } = world;
    await allowedLongAgo();
    const ids = [await world.addVideo(), await world.addVideo(), await world.addVideo()];
    await Promise.all([
      ...ids.map((id) => send([look(id, ago(5), someDetail)])),
      answer('denied'),
      ...ids.map((id) => send([look(id, ago(4), someDetail)])),
    ]);
    const rows = await kept();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject(noDetail);
    }
  });
});
