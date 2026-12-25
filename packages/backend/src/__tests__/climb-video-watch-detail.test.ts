import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CONSENT_VERSION, WATCH_DETAIL_COPY_VERSION } from '@boardsesh/consent';
import { userAnalyticsConsentEvents as answers } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';

import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { activeUsersMutations } from '../graphql/resolvers/users/active-users';
import { logger } from '../utils/logger';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { signedOut } from './helpers/climb-video-world';
import {
  ago,
  climbVideoWatchWorld,
  momentAfter,
  noDetail,
  someDetail,
  type ClimbVideoWatchWorld,
} from './helpers/climb-video-watch-world';

let world: ClimbVideoWatchWorld;
const purge = () =>
  activeUsersMutations.purgeExpiredUserActivity(null, {}, {
    ...signedOut(),
    transport: 'http',
    isCronAuthenticated: true,
  } as ConnectionContext);
/** What an older server does, or a newer one that could not clear. */
const sayNoElsewhere = (userId: string) =>
  db.insert(answers).values({ userId, analytics: 'denied', version: CONSENT_VERSION, source: 'web' });

beforeEach(async () => {
  resetAllRateLimits();
  world = await climbVideoWatchWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('how they watched', () => {
  it('is kept only for a climber who allowed analytics', async () => {
    const { send, look, keptOf, people, allowedLongAgo, answer } = world;
    const id = await world.addVideo();
    const looks = [look(id, ago(5), someDetail)];
    // No answer, and a No, before and after they said it.
    await send(looks);
    await send(looks, people.follower);
    const no = await answer('denied', people.follower);
    await send([...looks, look(id, await momentAfter(no.decidedAt), someDetail)], people.follower);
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
    const yes = await answer('granted');
    await send([before]);
    expect(await keptOf(id)).toMatchObject(noDetail);
    await send([look(id, await momentAfter(yes.decidedAt), { watchedMs: 700 })]);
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

describe('the text they agreed to', () => {
  /** What an app from before the text had a number sends, and a screen that shows only a part of it. */
  const olderText = null;

  it('has to name it, and the way they said yes before is not asked for again', async () => {
    const { send, look, keptOf, people, allowedLongAgo, answer } = world;
    const id = await world.addVideo();
    await allowedLongAgo(world.watcher, olderText);
    const old = await answer('granted', people.follower, olderText);
    const yes = await answer('granted', people.insider);
    const later = await momentAfter(yes.decidedAt > old.decidedAt ? yes.decidedAt : old.decidedAt);
    for (const userId of [world.watcher, people.follower, people.insider]) {
      await send([look(id, later, someDetail)], userId);
    }
    expect(await keptOf(id)).toMatchObject({ lastWatchedAt: expect.any(Date), ...noDetail });
    expect(await keptOf(id, people.follower)).toMatchObject(noDetail);
    expect(await keptOf(id, people.insider)).toMatchObject(someDetail);
  });

  it('is the text of their newest yes', async () => {
    const { send, look, keptOf, answer } = world;
    const id = await world.addVideo();
    await answer('granted', world.watcher, olderText);
    const yes = await answer('granted');
    await send([look(id, await momentAfter(yes.decidedAt), someDetail)]);
    expect(await keptOf(id)).toMatchObject(someDetail);
    // Again on a phone with the older text: we stop, and keep nothing they may not know of.
    const older = await answer('granted', world.watcher, olderText);
    await send([look(id, await momentAfter(older.decidedAt), someDetail)]);
    expect(await keptOf(id)).toMatchObject(noDetail);
  });

  it('can be a newer one than the first that named it', async () => {
    const { send, look, keptOf, allowedLongAgo } = world;
    const id = await world.addVideo();
    await allowedLongAgo(world.watcher, WATCH_DETAIL_COPY_VERSION + 1);
    await send([look(id, ago(5), someDetail)]);
    expect(await keptOf(id)).toMatchObject(someDetail);
  });

  it('decides what Settings says we keep', async () => {
    const { keepsDetail, answer, turn, people } = world;
    expect(await keepsDetail()).toBe(false);
    await answer('granted', world.watcher, olderText);
    expect(await keepsDetail()).toBe(false);
    await answer('granted');
    expect(await keepsDetail()).toBe(true);
    expect(await keepsDetail(people.insider)).toBe(false);
    await turn(false);
    expect(await keepsDetail()).toBe(false);
    await turn(true);
    expect(await keepsDetail()).toBe(true);
    await answer('denied');
    expect(await keepsDetail()).toBe(false);
  });

  it('is asked for by nobody who is signed out', async () => {
    await expect(climbVideoQueries.videoWatchDetail(null, {}, signedOut())).rejects.toThrow();
  });
});

describe('a No that did not clear it', () => {
  it('does with the next look they send', async () => {
    const { send, look, keptOf, watcher, allowedLongAgo } = world;
    await allowedLongAgo();
    const id = await world.addVideo();
    await send([look(id, ago(5), someDetail)]);
    await sayNoElsewhere(watcher);
    expect(await keptOf(id)).toMatchObject(someDetail);
    await send([look(id, ago(4), someDetail)]);
    expect(await keptOf(id)).toMatchObject(noDetail);
  });

  it('does with the daily purge, and only for them', async () => {
    const { send, look, keptOf, kept, watcher, people, allowedLongAgo } = world;
    const id = await world.addVideo();
    for (const userId of [watcher, people.insider]) {
      await allowedLongAgo(userId);
      await send([look(id, ago(5), someDetail)], userId);
    }
    await sayNoElsewhere(watcher);
    await purge();
    expect(await keptOf(id)).toMatchObject({ lastWatchedAt: expect.any(Date), ...noDetail });
    expect(await keptOf(id, people.insider)).toMatchObject(someDetail);

    // A yes to the older text doesn't cover it either.
    await db.update(answers).set({ copyVersion: null }).where(eq(answers.userId, people.insider));
    await purge();
    expect(await keptOf(id, people.insider)).toMatchObject(noDetail);
    expect(await kept(people.insider)).toHaveLength(1);
  });

  it('is still a No when clearing fails', async () => {
    const { send, look, keptOf, watcher, allowedLongAgo, answer } = world;
    await allowedLongAgo();
    const id = await world.addVideo();
    await send([look(id, ago(5), someDetail)]);
    const logged = vi.spyOn(logger, 'error').mockReturnValue(logger);
    await db.execute(sql`CREATE OR REPLACE FUNCTION refuse_watch_change() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'not today'; END $$`);
    await db.execute(sql`CREATE TRIGGER refuse_watch_change BEFORE UPDATE ON climb_video_watches
      FOR EACH ROW EXECUTE FUNCTION refuse_watch_change()`);
    try {
      await expect(answer('denied')).resolves.toMatchObject({ analytics: 'denied' });
    } finally {
      await db.execute(sql`DROP TRIGGER refuse_watch_change ON climb_video_watches`);
      await db.execute(sql`DROP FUNCTION refuse_watch_change()`);
    }
    const stored = await db.select().from(answers).where(eq(answers.userId, watcher));
    expect(stored.map(({ analytics }) => analytics)).toContain('denied');
    expect(logged.mock.calls.map(([message]) => message as unknown)).toContainEqual(
      expect.stringContaining('"No thanks"'),
    );
    expect(await keptOf(id)).toMatchObject(someDetail);
    await purge();
    expect(await keptOf(id)).toMatchObject(noDetail);
  });
});
