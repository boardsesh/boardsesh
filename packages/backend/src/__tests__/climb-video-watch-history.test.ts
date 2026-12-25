import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { climbVideoWatches, climbVideoWatchSettings, hostedBetaVideos, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { activeUsersMutations } from '../graphql/resolvers/users/active-users';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { signedOut, viewer } from './helpers/climb-video-world';
import { ago, climbVideoWatchWorld, momentAfter, type ClimbVideoWatchWorld } from './helpers/climb-video-watch-world';

let world: ClimbVideoWatchWorld;
let id: string;

beforeEach(async () => {
  resetAllRateLimits();
  world = await climbVideoWatchWorld();
  id = await world.addVideo();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the switch', () => {
  it('is on until they turn it off, and off clears what is there', async () => {
    const { send, look, kept, isOn, turn, people } = world;
    await expect(isOn()).resolves.toBe(true);
    await send([look(id, ago(5))]);
    await send([look(id, ago(5))], people.insider);
    await expect(turn(false)).resolves.toBe(false);
    await expect(isOn()).resolves.toBe(false);
    expect(await kept()).toEqual([]);
    // It is their own switch and their own list.
    await expect(isOn(people.insider)).resolves.toBe(true);
    expect(await kept(people.insider)).toHaveLength(1);

    await expect(send([look(id, await momentAfter())])).resolves.toBe(true);
    expect(await kept()).toEqual([]);
  });

  it('starts from now when it goes back on', async () => {
    const { send, look, kept, turn } = world;
    await turn(false);
    const whileOff = look(id, new Date());
    await momentAfter();
    await expect(turn(true)).resolves.toBe(true);
    await send([whileOff]);
    expect(await kept()).toEqual([]);
    await send([look(id, await momentAfter())]);
    expect(await kept()).toHaveLength(1);
  });

  it('clears nothing when it was on already', async () => {
    const { send, look, kept, turn } = world;
    await turn(true);
    await send([look(id, ago(5))]);
    await turn(true);
    expect(await kept()).toHaveLength(1);
  });

  it('wins from a phone that sends at that very moment', async () => {
    const { send, look, kept, turn } = world;
    const others = [await world.addVideo(), await world.addVideo()];
    await Promise.all([
      send([look(id, ago(5))]),
      send([look(others[0], ago(5))]),
      turn(false),
      send([look(others[1], ago(5))]),
    ]);
    expect(await kept()).toEqual([]);
  });

  it('needs an account, and does not wait for the switch for watching', async () => {
    const { turn, clear, isOn } = world;
    for (const refused of [
      climbVideoQueries.videoWatchHistory(null, {}, signedOut()),
      climbVideoMutations.setVideoWatchHistory(null, { enabled: false }, signedOut()),
      climbVideoMutations.clearClimbVideoWatches(null, {}, signedOut()),
    ]) {
      await expect(refused).rejects.toThrow('Authentication');
    }
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(turn(false)).resolves.toBe(false);
    await expect(isOn()).resolves.toBe(false);
    await expect(clear()).resolves.toBe(true);
  });
});

describe('clearing', () => {
  it('forgets their own, leaves the switch, and what another phone sends late stays gone', async () => {
    const { send, look, kept, clear, turn, isOn, people } = world;
    const watched = look(id, ago(5));
    await send([watched]);
    await send([watched], people.insider);
    await expect(clear()).resolves.toBe(true);
    await expect(isOn()).resolves.toBe(true);
    await send([watched]);
    expect(await kept()).toEqual([]);
    expect(await kept(people.insider)).toHaveLength(1);
    await send([look(id, await momentAfter())]);
    expect(await kept()).toHaveLength(1);

    await turn(false);
    await clear();
    await expect(isOn()).resolves.toBe(false);
  });
});

describe('what they watched is gone', () => {
  it('with their account, and so is the switch', async () => {
    const { send, look, kept, clear, watcher, people } = world;
    await clear();
    await send([look(id, await momentAfter())]);
    await send([look(id, ago(5))], people.insider);
    await db.delete(users).where(eq(users.id, watcher));
    expect(await kept()).toEqual([]);
    expect(await db.select().from(climbVideoWatchSettings).where(eq(climbVideoWatchSettings.userId, watcher))).toEqual(
      [],
    );
    expect(await kept(people.insider)).toHaveLength(1);
    // A phone that is still signed in on an account that is no more.
    await expect(send([look(id, await momentAfter())])).resolves.toBe(true);
    await expect(world.turn(false)).resolves.toBe(false);
    expect(await kept()).toEqual([]);
  });

  it('with the video', async () => {
    const { send, look, kept, people } = world;
    const other = await world.addVideo();
    await send([look(id, ago(5)), look(other, ago(5))]);
    await climbVideoMutations.deleteClimbVideo(null, { id }, viewer(people.owner));
    await vi.waitFor(async () => expect(await world.row(id)).toBeUndefined());
    expect((await kept()).map(({ videoId }) => videoId)).toEqual([other]);
  });

  it('180 days after they last watched it, with the daily purge', async () => {
    const { watcher, kept, people } = world;
    const days = (count: number) => ago(count * 24 * 60);
    const [old, watchedAgain] = [await world.addVideo(), await world.addVideo()];
    await db.insert(climbVideoWatches).values([
      { userId: watcher, videoId: old, firstWatchedAt: days(300), lastWatchedAt: days(181) },
      { userId: people.insider, videoId: old, firstWatchedAt: days(300), lastWatchedAt: days(181) },
      { userId: watcher, videoId: watchedAgain, firstWatchedAt: days(300), lastWatchedAt: days(179) },
    ]);
    const cron = { ...signedOut(), transport: 'http', isCronAuthenticated: true } as ConnectionContext;
    await activeUsersMutations.purgeExpiredUserActivity(null, {}, cron);
    expect((await kept()).map(({ videoId }) => videoId)).toEqual([watchedAgain]);
    expect(await kept(people.insider)).toEqual([]);
    expect(await db.select().from(hostedBetaVideos).where(eq(hostedBetaVideos.id, old))).toHaveLength(1);
  });
});
