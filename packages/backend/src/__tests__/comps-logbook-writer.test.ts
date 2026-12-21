import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { parseClimbedAt } from '@boardsesh/db/queries/sessions/inferred';
import type { MyCompEntry } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { compMutations } from '../graphql/resolvers/comps';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { tickQueries } from '../graphql/resolvers/ticks/queries';
import { recomputeClimbStats } from '../graphql/resolvers/ticks/recompute-climb-stats';
import { recomputeClimbStatsNow } from '../graphql/resolvers/ticks/debounced-climb-stats-publisher';
import { writeCompCategoryLogbook } from '../services/comp-logbook/writer';
import {
  COMP_USERS,
  authCtx,
  restoreGymCompsFlag,
  seedCompWorld,
  setGymCompsFlag,
  type CompSeed,
} from './helpers/comps-fixtures';
import { control, fall, judge, liveWorld, score, top, voidOf, type LiveWorld } from './helpers/comps-live-fixtures';
import {
  COMP_CLIMBERS,
  compTicksOf,
  eventTimes,
  insertCompClimbers,
  joinAs,
  rungClimbs,
} from './helpers/comps-entry-fixtures';

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../graphql/resolvers/ticks/debounced-climb-stats-publisher')>()),
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => undefined),
}));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({ publishDebouncedSessionStats: vi.fn() }));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

/**
 * The comp logbook writer (docs/product/gym-comps.md, "Logbook ticks"): one
 * tick per rung each climber with an account went on, written once the
 * category is over, rewritten after a reopen, and never over the climber's own
 * edits or deletions.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
  await insertCompClimbers();
  await db.delete(dbSchema.boardseshTicks).where(inArray(dbSchema.boardseshTicks.userId, Object.values(COMP_CLIMBERS)));
  vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'true');
  vi.mocked(recomputeClimbStatsNow).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  restoreGymCompsFlag();
});

type Entries = Record<keyof typeof COMP_CLIMBERS, MyCompEntry>;

type Script = {
  world: LiveWorld;
  entries: Entries;
  climbs: Map<string, string>;
  /** Event ids worth pointing at later. */
  events: { anaFlash: string; anaTop2: string; anaFall2: string; benTop: string; deeFall: string };
};

/**
 * Two lives, a ladder of three. Ana flashes rung 1 and sends rung 2 on her
 * second go; Ben sends rung 1 on his second; Cal falls off rung 1 twice and is
 * out; Dee falls once and withdraws; Eve is a no-show; Fay, typed in by the
 * host with no account, flashes rung 1.
 */
async function runScript(): Promise<Script> {
  const world = await liveWorld(seed, { consenting: ['Fay'], lives: 2 });
  const entries = {} as Entries;
  for (const [key, userId] of Object.entries(COMP_CLIMBERS) as [keyof Entries, string][]) {
    entries[key] = await joinAs(userId, world, key.charAt(0).toUpperCase() + key.slice(1));
  }
  await compMutations.setCompEntrantStatus(null, { entrantUuid: entries.eve.entrantUuid, status: 'no_show' }, judge());
  await control('startCompCategory', world.categoryUuid);
  const [rung1, rung2] = world.rungs;
  const anaFlash = top(entries.ana.entrantUuid, rung1);
  const benTop = top(entries.ben.entrantUuid, rung1);
  const deeFall = fall(entries.dee.entrantUuid, rung1);
  await score(world.categoryUuid, [
    anaFlash,
    fall(entries.ben.entrantUuid, rung1),
    benTop,
    fall(entries.cal.entrantUuid, rung1),
    fall(entries.cal.entrantUuid, rung1),
    deeFall,
    { id: uuidv4(), kind: 'withdraw', entrantUuid: entries.dee.entrantUuid, rungUuid: rung1 },
    top(world.entrants.Fay, rung1),
  ]);
  await control('advanceCompRung', world.categoryUuid);
  const anaFall2 = fall(entries.ana.entrantUuid, rung2);
  const anaTop2 = top(entries.ana.entrantUuid, rung2);
  await score(world.categoryUuid, [anaFall2]);
  await score(world.categoryUuid, [anaTop2]);
  await control('endCompCategory', world.categoryUuid);
  return {
    world,
    entries,
    climbs: await rungClimbs(world.categoryUuid),
    events: {
      anaFlash: anaFlash.id,
      anaTop2: anaTop2.id,
      anaFall2: anaFall2.id,
      benTop: benTop.id,
      deeFall: deeFall.id,
    },
  };
}

const summaryOf = (ticks: Awaited<ReturnType<typeof compTicksOf>>) =>
  ticks.map((tick) => ({ climbUuid: tick.climbUuid, status: tick.status, attemptCount: tick.attemptCount }));

async function allCompTicks() {
  return db.select().from(dbSchema.boardseshTicks).where(eq(dbSchema.boardseshTicks.origin, 'comp'));
}

describe('writeCompCategoryLogbook', () => {
  it('writes one tick per rung each climber with an account went on', async () => {
    const { world, climbs, events } = await runScript();
    const [rung1, rung2] = world.rungs.map((uuid) => climbs.get(uuid)!);

    const summary = await writeCompCategoryLogbook(world.categoryUuid);
    expect(summary).toMatchObject({ skipped: false, climbers: 5, inserted: 5, updated: 0, removed: 0, failed: 0 });

    const ana = await compTicksOf(COMP_CLIMBERS.ana);
    expect(summaryOf(ana)).toEqual([
      { climbUuid: rung1, status: 'flash', attemptCount: 1 },
      { climbUuid: rung2, status: 'send', attemptCount: 2 },
    ]);
    expect(ana[0]).toMatchObject({
      origin: 'comp',
      angle: 40,
      isMirror: false,
      boardId: seed.board.id,
      boardType: 'kilter',
    });
    // Dated from the last go that counts on that climb.
    const recorded = await eventTimes();
    expect(parseClimbedAt(ana[1].climbedAt).getTime()).toBe(recorded.get(events.anaTop2)!.getTime());
    // Grouped into a session like any other tick.
    expect(ana.every((tick) => tick.sessionId !== null)).toBe(true);

    expect(summaryOf(await compTicksOf(COMP_CLIMBERS.ben))).toEqual([
      { climbUuid: rung1, status: 'send', attemptCount: 2 },
    ]);
    expect(summaryOf(await compTicksOf(COMP_CLIMBERS.cal))).toEqual([
      { climbUuid: rung1, status: 'attempt', attemptCount: 2 },
    ]);
    // Withdrawn: the goes they had stay theirs.
    expect(summaryOf(await compTicksOf(COMP_CLIMBERS.dee))).toEqual([
      { climbUuid: rung1, status: 'attempt', attemptCount: 1 },
    ]);
    // No-show and no account: nothing.
    expect(await compTicksOf(COMP_CLIMBERS.eve)).toEqual([]);
    expect(await allCompTicks()).toHaveLength(5);

    // The judge stays in the ledger, off every tick.
    const ledger = await db.select().from(dbSchema.compLogbookTicks);
    expect(ledger).toHaveLength(5);
    expect(new Set(ledger.map((row) => row.recordedBy))).toEqual(new Set([COMP_USERS.judge]));

    // The climber's logbook shows them, and the counts follow after commit.
    const logbook = (await tickQueries.userTicks(
      null,
      { userId: COMP_CLIMBERS.ana, boardType: 'kilter' },
      authCtx(COMP_CLIMBERS.ana),
    )) as Array<{ uuid: string }>;
    expect(logbook.map((tick) => tick.uuid).sort()).toEqual(ana.map((tick) => tick.uuid).sort());
    expect(vi.mocked(recomputeClimbStatsNow)).toHaveBeenCalledWith('kilter', rung1, 40);
    expect(vi.mocked(recomputeClimbStatsNow)).toHaveBeenCalledWith('kilter', rung2, 40);
  });

  it('satisfies the managed tick column: comp ticks carry no opinion, so they stay unmanaged', async () => {
    const { world } = await runScript();
    await writeCompCategoryLogbook(world.categoryUuid);
    // opinion_managed is NOT NULL DEFAULT false in the database ahead of the model (#8956).
    const rows = await db.execute<{ managed: boolean; quality: number | null; difficulty: number | null }>(sql`
      SELECT opinion_managed AS managed, quality, difficulty FROM boardsesh_ticks WHERE origin = 'comp'`);
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => row.managed === false && row.quality === null && row.difficulty === null)).toBe(true);
  });

  it('counts comp sends as Boardsesh ascents', async () => {
    const { world, climbs } = await runScript();
    await writeCompCategoryLogbook(world.categoryUuid);
    const rung1 = climbs.get(world.rungs[0])!;
    await recomputeClimbStats('kilter', rung1, 40);
    const [stats] = await db
      .select({ count: dbSchema.boardClimbStats.boardseshAscensionistCount })
      .from(dbSchema.boardClimbStats)
      .where(and(eq(dbSchema.boardClimbStats.climbUuid, rung1), eq(dbSchema.boardClimbStats.angle, 40)));
    // Ana and Ben sent it; Cal's and Dee's attempts do not count.
    expect(stats.count).toBe(2);
  });

  it('writes nothing new on a second run', async () => {
    const { world } = await runScript();
    await writeCompCategoryLogbook(world.categoryUuid);
    const before = await allCompTicks();

    const again = await writeCompCategoryLogbook(world.categoryUuid);
    expect(again).toMatchObject({ inserted: 0, updated: 0, removed: 0, keptByClimber: 0 });
    expect(await allCompTicks()).toEqual(before);
  });

  it('rewrites the same rows after a reopen and removes ticks that no longer count', async () => {
    const { world, climbs, events } = await runScript();
    await writeCompCategoryLogbook(world.categoryUuid);
    const [rung1, rung2] = world.rungs.map((uuid) => climbs.get(uuid)!);
    const anaBefore = await compTicksOf(COMP_CLIMBERS.ana);
    const [deeTick] = await compTicksOf(COMP_CLIMBERS.dee);

    await control('reopenCompCategory', world.categoryUuid);
    await score(world.categoryUuid, [voidOf(events.anaTop2), voidOf(events.benTop), voidOf(events.deeFall)]);
    await control('endCompCategory', world.categoryUuid);
    const rewrite = await writeCompCategoryLogbook(world.categoryUuid);
    expect(rewrite).toMatchObject({ inserted: 0, updated: 2, removed: 1, keptByClimber: 0 });

    const anaAfter = await compTicksOf(COMP_CLIMBERS.ana);
    expect(anaAfter.map((tick) => tick.uuid)).toEqual(anaBefore.map((tick) => tick.uuid));
    expect(summaryOf(anaAfter)).toEqual([
      { climbUuid: rung1, status: 'flash', attemptCount: 1 },
      { climbUuid: rung2, status: 'attempt', attemptCount: 1 },
    ]);
    expect(parseClimbedAt(anaAfter[1].climbedAt).getTime()).toBe((await eventTimes()).get(events.anaFall2)!.getTime());
    expect(summaryOf(await compTicksOf(COMP_CLIMBERS.ben))).toEqual([
      { climbUuid: rung1, status: 'attempt', attemptCount: 1 },
    ]);
    // Dee's only go was voided: the tick goes, with a tombstone for phones.
    expect(await compTicksOf(COMP_CLIMBERS.dee)).toEqual([]);
    const tombstones = await db
      .select()
      .from(dbSchema.syncDeletions)
      .where(eq(dbSchema.syncDeletions.recordId, deeTick.uuid));
    expect(tombstones).toHaveLength(1);
    expect(await db.select().from(dbSchema.compLogbookTicks)).toHaveLength(4);
  });

  it('never writes over a tick the climber edited, nor brings back one they deleted', async () => {
    const { world, events } = await runScript();
    await writeCompCategoryLogbook(world.categoryUuid);
    const [anaFlash] = await compTicksOf(COMP_CLIMBERS.ana);
    const [benTick] = await compTicksOf(COMP_CLIMBERS.ben);
    const [calTick] = await compTicksOf(COMP_CLIMBERS.cal);
    for (const [tick, userId] of [
      [anaFlash, COMP_CLIMBERS.ana],
      [benTick, COMP_CLIMBERS.ben],
    ] as const) {
      await tickMutations.updateTick(null, { uuid: tick.uuid, input: { comment: 'Comp day!' } }, authCtx(userId));
    }
    expect(await tickMutations.deleteTick(null, { uuid: calTick.uuid }, authCtx(COMP_CLIMBERS.cal))).toBe(true);

    // The rewrite no longer owes Ana's flash (nor, without it, her rung 2): edited and unplanned.
    // It still owes Ben a tick, now an attempt: edited and planned. And Cal his attempt: deleted and planned.
    await control('reopenCompCategory', world.categoryUuid);
    await score(world.categoryUuid, [voidOf(events.anaFlash), voidOf(events.benTop)]);
    await control('endCompCategory', world.categoryUuid);
    const rewrite = await writeCompCategoryLogbook(world.categoryUuid);
    // One count per ticked-off ledger row, however it was left out: never two for one row.
    expect(rewrite).toMatchObject({ inserted: 0, updated: 0, removed: 1, keptByClimber: 3 });
    expect(await writeCompCategoryLogbook(world.categoryUuid)).toMatchObject({ removed: 0, keptByClimber: 3 });

    // Her untouched rung 2 tick went; the ticks they edited stay as they left them.
    const anaAfter = await compTicksOf(COMP_CLIMBERS.ana);
    expect(anaAfter).toHaveLength(1);
    expect(anaAfter[0]).toMatchObject({ uuid: anaFlash.uuid, status: 'flash', comment: 'Comp day!' });
    expect(await compTicksOf(COMP_CLIMBERS.ben)).toMatchObject([
      { uuid: benTick.uuid, status: 'send', attemptCount: 2, comment: 'Comp day!' },
    ]);
    expect(await compTicksOf(COMP_CLIMBERS.cal)).toEqual([]);
  });

  it('writes nothing for a category still running, or while the flag is off', async () => {
    const world = await liveWorld(seed, { consenting: [], start: false });
    const ana = await joinAs(COMP_CLIMBERS.ana, world, 'Ana');
    await control('startCompCategory', world.categoryUuid);
    await score(world.categoryUuid, [top(ana.entrantUuid, world.rungs[0])]);
    expect((await writeCompCategoryLogbook(world.categoryUuid)).skipped).toBe(true);

    await control('endCompCategory', world.categoryUuid);
    setGymCompsFlag(false);
    expect((await writeCompCategoryLogbook(world.categoryUuid)).skipped).toBe(true);
    expect(await compTicksOf(COMP_CLIMBERS.ana)).toEqual([]);
    setGymCompsFlag(true);
    expect((await writeCompCategoryLogbook(world.categoryUuid)).inserted).toBe(1);
  });
});
