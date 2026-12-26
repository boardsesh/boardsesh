import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { transactionWithAfterCommit } from '../db/after-commit';
import { db } from '../db/client';
import { refitVideos } from '../services/hosted-beta/logs';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { untilWaiting } from './helpers/climber-report-world';
import type { LogAudience } from './helpers/climb-video-logs';
import { climbVideoLogWorld, type ClimbVideoLogWorld } from './helpers/climb-video-log-world';
import { watchedBy } from './helpers/climb-video-sight';

vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(),
}));

const { boardseshTicks: ticks, syncDeletions } = schema;
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
let world: ClimbVideoLogWorld;

beforeEach(async () => {
  world = await climbVideoLogWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** As a sync does it: the row and nothing else. A trigger writes down that it went. */
const loseLog = (uuid: string) => db.delete(ticks).where(eq(ticks.uuid, uuid));

describe('a video without a log', () => {
  it('goes on the one that comes later, and stays there', async () => {
    const id = await world.addVideo();
    await runHostedBetaCleanup();
    await expect(world.storedLog(id)).resolves.toBeNull();
    const first = await world.addLog(world.on, { status: 'attempt', angle: 20 });
    await runHostedBetaCleanup();
    await expect(world.storedLog(id)).resolves.toBe(first);
    // A better one changes nothing. Only the climber moves it now.
    await world.addLog(world.on);
    await runHostedBetaCleanup();
    await expect(world.storedLog(id)).resolves.toBe(first);
  });

  it('is looked at for 30 days', async () => {
    const [inTime, late] = [
      await world.addVideo({ postedAt: daysAgo(29.9) }),
      await world.addVideo({ postedAt: daysAgo(30.1) }),
    ];
    const log = await world.addLog(world.on);
    await refitVideos();
    await expect(world.storedLog(inTime)).resolves.toBe(log);
    await expect(world.storedLog(late)).resolves.toBeNull();
  });

  it('finds a log under another name of the climb', async () => {
    const [merged, alsoMerged] = [await world.addClimb(), await world.addClimb()];
    await world.mergeInto(world.on, merged);
    await world.mergeInto(world.on, alsoMerged);
    const id = await world.addVideo({}, merged);
    const log = await world.addLog(alsoMerged);
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(log);
  });

  it('never goes on somebody else’s log, or one of another climb', async () => {
    const id = await world.addVideo();
    await world.addLog(world.on, { userId: world.people.setter });
    await world.addLog(await world.addClimb());
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBeNull();
  });

  const levels: LogAudience[] = ['only_me', 'followers', 'public'];
  it.each(levels.flatMap((video) => levels.map((log) => [video, log] as const)))(
    'for %s, and a log for %s: never opens up',
    async (own, ofLog) => {
      const id = await world.addVideo();
      await world.setAudience(id, own, 'beta');
      const log = await world.addLog(world.on);
      await world.setAudience(log, ofLog);
      await refitVideos();
      const isFitting = levels.indexOf(ofLog) <= levels.indexOf(own);
      await expect(world.storedLog(id)).resolves.toBe(isFitting ? log : null);
      await expect(world.ownAudience(id)).resolves.toBe(isFitting ? undefined : own);
    },
  );

  it('leaves clips of the pilot and videos being deleted alone', async () => {
    await world.addLog(world.on);
    const ids = [await world.addVideo({ postedAt: null }), await world.addVideo({ userId: null })];
    await refitVideos();
    for (const id of ids) {
      await expect(world.storedLog(id)).resolves.toBeNull();
    }
  });
});

describe('a video whose log went without a word', () => {
  it.each<[LogAudience | undefined, 'watch' | 'nothing', 'watch' | 'nothing']>([
    [undefined, 'watch', 'watch'],
    ['followers', 'nothing', 'watch'],
    ['only_me', 'nothing', 'nothing'],
  ])('is closed until the sweep, and then as the log was (%s)', async (audience, stranger, follower) => {
    const tickUuid = await world.addLog(world.on);
    if (audience) {
      await world.setAudience(tickUuid, audience);
    }
    // However long ago it was posted.
    const id = await world.addVideo({ tickUuid, postedAt: daysAgo(300) });
    await loseLog(tickUuid);
    await world.expectSight(id, world.on, watchedBy('owner'));
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBeNull();
    await expect(world.look('stranger', id, world.on)).resolves.toMatchObject({ link: stranger });
    await expect(world.look('follower', id, world.on)).resolves.toMatchObject({ link: follower });
    await expect(world.look('owner', id, world.on)).resolves.toMatchObject({ link: 'watch' });
  });

  it('goes on another log that is no more open', async () => {
    const lost = await world.addLog(world.on);
    await world.setAudience(lost, 'followers');
    const id = await world.addVideo({ tickUuid: lost });
    const open = await world.addLog(world.on);
    await loseLog(lost);
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBeNull();
    await world.setAudience(open, 'only_me');
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(open);
    await expect(world.ownAudience(id)).resolves.toBeUndefined();
  });

  it('is known by what its climber chose, also when nothing says that the log went', async () => {
    const lost = await world.addLog(world.on);
    await world.setAudience(lost, 'only_me');
    const id = await world.addVideo({ tickUuid: lost });
    await loseLog(lost);
    await db.delete(syncDeletions).where(eq(syncDeletions.recordId, lost));
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBeNull();
    await expect(world.ownAudience(id)).resolves.toBe('only_me');
  });
});

it('keeps waiting, closed, for a log that never came', async () => {
  const tickUuid = randomUUID();
  const id = await world.addVideo({ tickUuid, postedAt: daysAgo(3) });
  await world.addLog(world.on);
  await runHostedBetaCleanup();
  await expect(world.storedLog(id)).resolves.toBe(tickUuid);
  await world.expectSight(id, world.on, watchedBy('owner'));
  // The phone was offline for three days.
  await world.addLog(world.on, { uuid: tickUuid });
  await expect(world.look('stranger', id, world.on)).resolves.toMatchObject({ link: 'watch' });
});

describe('a video whose log came later, for something else', () => {
  it.each(['climb', 'board'])('is as closed as that log, and goes on a fitting one (other %s)', async (other) => {
    const tickUuid = randomUUID();
    const id = await world.addVideo({ tickUuid, postedAt: daysAgo(300) });
    const elsewhere = other === 'climb' ? await world.addClimb() : { ...world.on, boardName: 'tension' };
    await world.addLog(elsewhere, { uuid: tickUuid });
    await world.setAudience(tickUuid, 'followers');
    const fitting = await world.addLog(world.on);
    await world.expectSight(id, world.on, watchedBy('follower', 'insider', 'owner'));
    // The one that fits is open to more people.
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBeNull();
    await expect(world.ownAudience(id)).resolves.toBe('followers');
    await db.update(schema.hostedBetaVideos).set({ tickUuid }).where(eq(schema.hostedBetaVideos.id, id));
    await world.setAudience(fitting, 'only_me');
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(fitting);
    await world.expectSight(id, world.on, watchedBy('owner'));
  });

  it('stays when that is another name of the climb', async () => {
    const merged = await world.addClimb();
    await world.mergeInto(world.on, merged);
    const tickUuid = await world.addLog(merged, { angle: 20 });
    const id = await world.addVideo({ tickUuid });
    await world.addLog(world.on);
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(tickUuid);
  });

  // One MoonBoard climb went into another, and that one into a third.
  const names = [0, 1, 2];
  describe.each(names)('of a climb that was merged twice, filmed under name %i', (filmed) => {
    it.each(names)('and logged under name %i: finds the log, and stays on it', async (logged) => {
      const climbs = [];
      for (const name of names) {
        climbs[name] = await world.addClimb({ boardType: 'moonboard' });
      }
      await world.mergeInto(climbs[1], climbs[0]);
      await world.mergeInto(climbs[2], climbs[1]);
      const id = await world.addVideo({}, climbs[filmed]);
      const log = await world.addLog(climbs[logged], { angle: 20 });
      await refitVideos();
      await expect(world.storedLog(id)).resolves.toBe(log);
      // One that fits better. The sweep doesn't even look.
      await world.addLog(climbs[filmed]);
      const looking = vi.spyOn(db, 'transaction');
      await refitVideos();
      expect(looking).not.toHaveBeenCalled();
      await expect(world.storedLog(id)).resolves.toBe(log);
    });
  });

  it('is found also when climbs were merged in a circle', async () => {
    const [one, other] = [
      await world.addClimb({ boardType: 'moonboard' }),
      await world.addClimb({ boardType: 'moonboard' }),
    ];
    await world.mergeInto(one, other);
    await world.mergeInto(other, one);
    const id = await world.addVideo({}, one);
    const log = await world.addLog(other);
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(log);
  });

  it('stays while somebody is changing that log', async () => {
    const tickUuid = await world.addLog(await world.addClimb());
    const id = await world.addVideo({ tickUuid });
    const fitting = await world.addLog(world.on);
    await db.transaction(async (tx) => {
      await tx.select().from(ticks).where(eq(ticks.uuid, tickUuid)).for('update');
      await refitVideos();
      await expect(world.storedLog(id)).resolves.toBe(tickUuid);
    });
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(fitting);
  });
});

it('never keeps the cleanup job from its deletions', async () => {
  const id = await world.addVideo({ userId: null });
  await db.execute(sql`ALTER TABLE board_climb_aliases RENAME TO aliases_away`);
  try {
    await runHostedBetaCleanup();
  } finally {
    await db.execute(sql`ALTER TABLE aliases_away RENAME TO board_climb_aliases`);
  }
  await expect(world.row(id)).resolves.toBeUndefined();
});

it('gets to every video, wherever it starts', async () => {
  const ids = await Promise.all(Array.from({ length: 12 }, () => world.addVideo()));
  const log = await world.addLog(world.on);
  const [middle] = [...ids].sort().slice(6);
  await refitVideos(new Date(), middle);
  await expect(Promise.all(ids.map(world.storedLog))).resolves.toEqual(ids.map(() => log));
});

describe('at the same moment', () => {
  /** Does this once the sweep has found a video to look at, and before it holds anything. */
  function justBefore(work: () => Promise<unknown>) {
    const transaction = db.transaction.bind(db);
    vi.spyOn(db, 'transaction').mockImplementationOnce(async (sweep, config) => {
      await work();
      return transaction(sweep, config);
    });
  }

  it('a climb is merged and the sweep has a video on a log of the other one', async () => {
    const other = await world.addClimb();
    const tickUuid = await world.addLog(other);
    const id = await world.addVideo({ tickUuid });
    await world.addLog(world.on);
    justBefore(() => world.mergeInto(world.on, other));
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(tickUuid);
  });

  it('the climber moves a video and the sweep has another log for it', async () => {
    const id = await world.addVideo({ tickUuid: await world.addLog(await world.addClimb()) });
    const chosen = await world.addLog(world.on, { angle: 20 });
    await world.addLog(world.on);
    justBefore(() =>
      db.update(schema.hostedBetaVideos).set({ tickUuid: chosen }).where(eq(schema.hostedBetaVideos.id, id)),
    );
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(chosen);
  });

  it('a deleted log and a video that is posted on it', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'followers');
    const video = world.input({ tickUuid });
    const { posting } = await transactionWithAfterCommit(async (tx) => {
      await tx.select().from(ticks).where(eq(ticks.uuid, tickUuid)).for('update');
      const waits = world.post(video);
      await untilWaiting(1);
      await tx.delete(ticks).where(eq(ticks.uuid, tickUuid));
      return { posting: waits };
    });
    await posting;
    // It names a log that is gone, which closes it, until the sweep reads who it was for.
    await expect(world.storedLog(video.id)).resolves.toBe(tickUuid);
    await refitVideos();
    await expect(world.storedLog(video.id)).resolves.toBeNull();
    await expect(world.ownAudience(video.id)).resolves.toBe('followers');
  });

  it('a video that is being posted and its log deleted after it', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const { id: boardId } = (
      await db
        .insert(schema.userBoards)
        .values({
          uuid: randomUUID(),
          slug: randomUUID(),
          ownerId: world.people.owner,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1',
          name: 'Home',
        })
        .returning()
    )[0];
    expect(boardId).toBeGreaterThan(0);
    const video = world.input({ tickUuid });
    // The row of the video can't be written yet, with the log in hand.
    const { both } = await transactionWithAfterCommit(async (tx) => {
      await tx.insert(schema.hostedBetaVideos).values({
        ...world.on,
        id: video.id,
        angle: 40,
        isMirror: false,
        bytes: 1,
        status: 'UPLOADING',
      });
      const posting = world.post(video).catch(() => undefined);
      await untilWaiting(1);
      const deleting = world.deleteLog(tickUuid, false);
      await untilWaiting(2);
      await tx.delete(schema.hostedBetaVideos).where(eq(schema.hostedBetaVideos.id, video.id));
      return { both: Promise.all([posting, deleting]) };
    });
    await both;
    await expect(world.storedLog(video.id)).resolves.toBeNull();
    await expect(world.ownAudience(video.id)).resolves.toBe('only_me');
  });

  it('a video that is being posted and its log opened to more people', async () => {
    const closed = await world.addLog(await world.addClimb());
    const fitting = await world.addLog(world.on);
    await world.setAudience(closed, 'only_me');
    await world.setAudience(fitting, 'only_me');
    // Of another climb, so the video looks for one that is as closed.
    const video = world.input({ tickUuid: closed });
    const { posting } = await transactionWithAfterCommit(async (tx) => {
      await tx.select().from(ticks).where(eq(ticks.uuid, fitting)).for('update');
      const waits = world.post(video);
      await untilWaiting(1);
      await tx
        .update(schema.contentPrivacy)
        .set({ audience: 'public' })
        .where(eq(schema.contentPrivacy.entityId, fitting));
      return { posting: waits };
    });
    await posting;
    await expect(world.storedLog(video.id)).resolves.toBeNull();
    await expect(world.ownAudience(video.id)).resolves.toBe('only_me');
  });

  it('the sweep never waits for a log that somebody is changing', async () => {
    const id = await world.addVideo();
    const log = await world.addLog(world.on);
    await db.transaction(async (tx) => {
      await tx.select().from(ticks).where(eq(ticks.uuid, log)).for('update');
      await refitVideos();
      await expect(world.storedLog(id)).resolves.toBeNull();
    });
    await refitVideos();
    await expect(world.storedLog(id)).resolves.toBe(log);
  });

  it('the climber closes a video while the sweep has a log for it', async () => {
    const id = await world.addVideo();
    await world.addLog(world.on);
    const { sweeping } = await transactionWithAfterCommit(async (tx) => {
      await tx.select().from(schema.hostedBetaVideos).where(eq(schema.hostedBetaVideos.id, id)).for('update');
      const waits = refitVideos();
      await untilWaiting(1);
      await tx
        .insert(schema.contentPrivacy)
        .values({ entityType: 'beta', entityId: id, ownerId: world.people.owner, audience: 'only_me' });
      return { sweeping: waits };
    });
    await sweeping;
    await expect(world.storedLog(id)).resolves.toBeNull();
    await expect(world.ownAudience(id)).resolves.toBe('only_me');
  });
});
