import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const copy = vi.hoisted(() => ({ since: null as string | null }));
vi.mock('@boardsesh/consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/consent')>()),
  get WATCH_DETAIL_COPY_SINCE() {
    return copy.since;
  },
}));

import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { viewer } from './helpers/climb-video-world';
import {
  ago,
  climbVideoWatchWorld,
  LONG_AGO,
  momentAfter,
  noDetail,
  someDetail,
  type ClimbVideoWatchWorld,
} from './helpers/climb-video-watch-world';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let world: ClimbVideoWatchWorld;
let id: string;

beforeEach(async () => {
  copy.since = LONG_AGO;
  resetAllRateLimits();
  world = await climbVideoWatchWorld();
  id = await world.addVideo();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** A phone with a clock that is this fast, and one look at the video, really five minutes ago. */
function phone(fast: number) {
  const by = (when: Date) => new Date(when.getTime() + fast);
  const watched = world.look(id, by(ago(5)), someDetail);
  const send = (looks = [watched]) => world.send(looks, world.watcher, fast);
  return { by, watched, send };
}

// Three days is more than we believe: nothing from that phone is kept at all.
describe.each([
  ['right', 0, 1],
  ['30 minutes fast', 30 * MINUTE, 1],
  ['30 minutes slow', -30 * MINUTE, 1],
  ['3 days slow', -3 * DAY, 1],
  ['3 days fast', 3 * DAY, 0],
])('a phone with a clock that is %s', (_name, fast, rows) => {
  it('counts one look once, also when it is sent three times', async () => {
    const { watched, send } = phone(fast);
    await world.allowedLongAgo();
    for (let time = 0; time < 3; time += 1) {
      await send();
    }
    const kept = await world.kept();
    expect(kept).toHaveLength(rows);
    for (const row of kept) {
      expect(row).toMatchObject({
        lastWatchedAt: new Date(watched.watchedAt),
        watchedMs: someDetail.watchedMs,
        replays: 1,
      });
    }
  });

  it('does not bring back what was cleared, and what they watch after it counts', async () => {
    const { by, send } = phone(fast);
    await send();
    expect(await world.kept()).toHaveLength(rows);
    await world.clear();
    await send();
    expect(await world.kept()).toEqual([]);
    await send([world.look(id, by(await momentAfter()))]);
    expect(await world.kept()).toHaveLength(rows);
  });

  it('does not bring back what the switch cleared', async () => {
    const { send } = phone(fast);
    await send();
    await world.turn(false);
    await world.turn(true);
    await send();
    expect(await world.kept()).toEqual([]);
  });

  it('does not bring back how they watched before a new yes', async () => {
    const { by, send } = phone(fast);
    await world.allowedLongAgo();
    await send();
    await world.answer('denied');
    const yes = await world.answer('granted');
    await send();
    for (const row of await world.kept()) {
      expect(row).toMatchObject(noDetail);
    }
    await send([world.look(id, by(await momentAfter(yes.decidedAt)), { watchedMs: 700 })]);
    expect((await world.kept()).map(({ watchedMs }) => watchedMs)).toEqual(rows === 0 ? [] : [700]);
  });
});

describe('the time it was sent', () => {
  it('has to be there', async () => {
    const watches = [world.look(id, ago(5))];
    for (const sentAt of [undefined, null, 'now', 12]) {
      await expect(
        climbVideoMutations.saveClimbVideoWatches(null, { watches, sentAt }, viewer(world.watcher)),
      ).rejects.toThrow('sentAt');
    }
    expect(await world.kept()).toEqual([]);
  });

  it('is never before a look: a clock that was put right does not bring back what was cleared', async () => {
    const { watched, send } = phone(30 * MINUTE);
    await send();
    await world.clear();
    await world.send([watched]);
    expect(await world.kept()).toEqual([]);
  });
});
