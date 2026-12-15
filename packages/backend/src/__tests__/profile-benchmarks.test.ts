import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  insertBenchmarkClimb,
  insertBenchmarkTick,
  insertBenchmarkUsers,
  insertBenchmarkWall,
  profileBenchmarksFor,
} from './helpers/profile-benchmarks-fixture';

/**
 * `profileBenchmarks` against real rows: which marks are a benchmark, which
 * sends count, and what a denominator holds. One Kilter list at 40 degrees:
 * four grade-18 benchmarks, one grade-20 and one grade-22 that needs a bigger
 * wall, plus climbs that look like benchmarks and are not.
 */

const climber = 'bench-climber';
const merger = 'bench-merger';
const walled = 'bench-walled';
// Most of their benchmark sends are on Kilter; two Tension benchmarks are November's first sends.
const twoBoards = 'bench-two-boards';

beforeAll(async () => {
  await insertBenchmarkUsers(climber, merger, walled, twoBoards);
  for (const uuid of ['b1', 'b2', 'b3', 'b4']) {
    await insertBenchmarkClimb(uuid, { 40: 18 });
  }
  await insertBenchmarkClimb('b5', { 40: 20 });
  await insertBenchmarkClimb('big', { 40: 22 }, { compatibleSizeIds: [14], requiredSetIds: [1, 2, 3] });
  await insertBenchmarkClimb('steep', { 40: null, 45: 24 });
  await insertBenchmarkClimb('not-a-number', { 40: 'NaN' });
  await insertBenchmarkClimb('zero', { 40: 0 });
  await insertBenchmarkClimb('cleared', { 40: null });
  await insertBenchmarkClimb('unlisted', { 40: 18 }, { isListed: false });
  await insertBenchmarkClimb('hidden', { 40: 18 }, { isHidden: true });
  await insertBenchmarkClimb('draft', { 40: 18 }, { isDraft: true, userId: climber });
  // A duplicate merged into `canonical`: its mark moved with it.
  await insertBenchmarkClimb('canonical', { 40: 20 });
  await insertBenchmarkClimb('merged-copy', { 40: null }, { isListed: false });
  await db.insert(dbSchema.boardClimbAliases).values({
    boardType: 'kilter',
    aliasUuid: 'merged-copy',
    canonicalUuid: 'canonical',
    source: 'test',
  });

  await insertBenchmarkTick('c-b1', climber, 'b1', { climbedAt: '2026-01-05 10:00:00', status: 'flash' });
  await insertBenchmarkTick('c-b1-again', climber, 'b1', { climbedAt: '2026-03-01 10:00:00' });
  await insertBenchmarkTick('c-b2', climber, 'b2', { climbedAt: '2026-03-31 23:30:00' });
  await insertBenchmarkTick('c-b3-attempt', climber, 'b3', { status: 'attempt', attemptCount: 3 });
  await insertBenchmarkTick('c-b5', climber, 'b5', { climbedAt: '2026-02-01 10:00:00' });
  await insertBenchmarkTick('c-b4-at-45', climber, 'b4', { angle: 45 });
  await insertBenchmarkTick('c-steep-at-40', climber, 'steep', { angle: 40 });
  await insertBenchmarkTick('c-steep', climber, 'steep', { angle: 45, climbedAt: '2026-01-01 10:00:00' });
  for (const uuid of ['not-a-number', 'zero', 'cleared', 'unlisted', 'hidden', 'draft']) {
    await insertBenchmarkTick(`c-${uuid}`, climber, uuid);
  }

  await insertBenchmarkTick('m-copy', merger, 'merged-copy', { climbedAt: '2026-01-01 10:00:00' });
  await insertBenchmarkTick('m-canonical', merger, 'canonical', { climbedAt: '2026-02-01 10:00:00' });

  const wall = await insertBenchmarkWall(walled);
  await insertBenchmarkTick('w-b1', walled, 'b1', { boardId: wall });
  await insertBenchmarkTick('w-b2', walled, 'b2', { boardId: wall });

  const tension = { boardType: 'tension', layoutId: 10 };
  await insertBenchmarkClimb('tb-medium', { 40: 20 }, tension);
  await insertBenchmarkClimb('tb-hard', { 40: 22 }, tension);
  for (const uuid of ['b1', 'b2', 'b3', 'b4']) {
    await insertBenchmarkTick(`two-${uuid}`, twoBoards, uuid, { climbedAt: '2026-06-10 18:00:00' });
  }
  await insertBenchmarkTick('two-tb-medium', twoBoards, 'tb-medium', {
    boardType: 'tension',
    climbedAt: '2026-11-04 18:00:00',
  });
  await insertBenchmarkTick('two-tb-hard', twoBoards, 'tb-hard', {
    boardType: 'tension',
    climbedAt: '2026-11-21 18:00:00',
    status: 'flash',
  });
});

describe('profileBenchmarks: what counts', () => {
  it('counts sends of real benchmarks at their angle, per grade, against the listed climbs', async () => {
    const result = await profileBenchmarksFor(climber, { boardType: 'kilter' }, climber);
    expect(result.setup).toMatchObject({ boardType: 'kilter', layoutId: 1, angle: 40, benchmarkTerm: 'verified' });
    // b1, b2 at 18 and b5 at 20. The attempt on b3, the 45° send of b4, and every
    // climb that only looks like a benchmark (NaN, 0, cleared, unlisted, hidden,
    // a draft) count for nothing.
    expect(result.grades).toEqual([
      { difficulty: 18, done: 2, total: 4, completedOn: null },
      { difficulty: 20, done: 1, total: 2, completedOn: null },
      { difficulty: 22, done: 0, total: 1, completedOn: null },
    ]);
    expect(result.overall).toEqual({ done: 3, total: 7 });
    // Half done at 18 and at 20; 20 has one left, 18 two.
    expect(result.closest).toEqual({ difficulty: 20, done: 1, total: 2, completedOn: null });
  });

  it('counts the 45 degree list on its own setup, and a send at 40 never reaches it', async () => {
    const result = await profileBenchmarksFor(climber, { boardType: 'kilter' }, climber);
    expect(result.setups.map((setup) => [setup.angle, setup.done, setup.total])).toEqual([
      [40, 3, 7],
      [45, 1, 1],
    ]);
  });

  it('counts a merged climb once, under its canonical climb', async () => {
    const result = await profileBenchmarksFor(merger, { boardType: 'kilter' }, merger);
    const grade20 = result.grades.find((row) => row.difficulty === 20);
    expect(grade20).toEqual({ difficulty: 20, done: 1, total: 2, completedOn: null });
    expect(result.overall.done).toBe(1);
  });

  it('dates a first send in the viewer zone and fills the recap period', async () => {
    const result = await profileBenchmarksFor(
      climber,
      { boardType: 'kilter', month: '2026-03', timeZone: 'America/New_York' },
      climber,
    );
    // 23:30 UTC on 31 March is still 31 March in New York, so b2 is a March first send.
    expect(result.period).toMatchObject({ month: '2026-03', firstSends: 1, completedGrades: [] });
    expect(result.period?.examples).toHaveLength(1);
    expect(result.period?.examples[0]).toMatchObject({
      climbUuid: 'b2',
      climbName: 'Climb b2',
      difficulty: 18,
      status: 'send',
      date: '2026-03-31',
      frames: 'p1r12p2r13-b2',
    });
    const inSydney = await profileBenchmarksFor(
      climber,
      { boardType: 'kilter', month: '2026-03', timeZone: 'Australia/Sydney' },
      climber,
    );
    expect(inSydney.period?.firstSends).toBe(0);
  });

  it('answers a setup asked for by name and keeps listing every setup in scope', async () => {
    const result = await profileBenchmarksFor(
      climber,
      { boardType: 'kilter', setup: { boardType: 'kilter', layoutId: 1, angle: 45 } },
      climber,
    );
    expect(result.setup).toMatchObject({ angle: 45, done: 1, total: 1 });
    expect(result.grades).toEqual([{ difficulty: 24, done: 1, total: 1, completedOn: '2026-01-01' }]);
    expect(result.setups).toHaveLength(2);
  });

  it('counts for the wall the sends were logged on: a climb that needs a bigger wall leaves the list', async () => {
    const result = await profileBenchmarksFor(walled, { boardType: 'kilter' }, walled);
    expect(result.setup).toMatchObject({ sizeId: 10, setIds: [1, 2], done: 2, total: 6 });
  });

  it('has nothing for a board without a list or a climber without a benchmark send', async () => {
    expect((await profileBenchmarksFor(climber, { boardType: 'tension' }, climber)).setup).toBeNull();
    // A spray wall never has an official list, so it is never read.
    expect((await profileBenchmarksFor(climber, { boardType: 'spray' }, climber)).setups).toEqual([]);
    const spraySetup = { boardType: 'spray', layoutId: 1, angle: 40 };
    expect((await profileBenchmarksFor(climber, { setup: spraySetup }, climber)).setup).toBeNull();
    const nobody = await profileBenchmarksFor('bench-nobody', {}, null);
    expect(nobody).toMatchObject({ setup: null, setups: [], grades: [], overall: { done: 0, total: 0 } });
  });

  it('drops a benchmark the moment its mark is cleared, from the count and the list', async () => {
    await db
      .update(dbSchema.boardClimbStats)
      .set({ benchmarkDifficulty: null })
      .where(eq(dbSchema.boardClimbStats.climbUuid, 'b5'));
    const result = await profileBenchmarksFor(climber, { boardType: 'kilter' }, climber);
    expect(result.grades.find((row) => row.difficulty === 20)).toEqual({
      difficulty: 20,
      done: 0,
      total: 1,
      completedOn: null,
    });
  });
});

describe('profileBenchmarks: the period covers every setup in scope', () => {
  const sumOfSetups = (result: { setups: Array<{ firstSendsInPeriod: number }> }) =>
    result.setups.reduce((sum, setup) => sum + setup.firstSendsInPeriod, 0);

  it('counts a month of first sends on a board other than the default setup', async () => {
    const result = await profileBenchmarksFor(twoBoards, { month: '2026-11' }, twoBoards);
    // The default setup is the Kilter one, with the most benchmark sends.
    expect(result.setup).toMatchObject({ boardType: 'kilter', done: 4, firstSendsInPeriod: 0 });
    expect(result.setups.map((setup) => [setup.boardType, setup.firstSendsInPeriod])).toEqual([
      ['kilter', 0],
      ['tension', 2],
    ]);
    expect(result.period).toMatchObject({ month: '2026-11', firstSends: 2, completedGrades: [] });
    expect(result.period?.examples).toEqual([
      expect.objectContaining({ boardType: 'tension', layoutId: 10, climbUuid: 'tb-hard', status: 'flash' }),
      expect.objectContaining({
        boardType: 'tension',
        layoutId: 10,
        climbUuid: 'tb-medium',
        climbName: 'Climb tb-medium',
      }),
    ]);
    expect(sumOfSetups(result)).toBe(result.period?.firstSends);
  });

  it('sums every setup over a year', async () => {
    const result = await profileBenchmarksFor(twoBoards, { year: 2026 }, twoBoards);
    expect(result.period?.firstSends).toBe(6);
    expect(sumOfSetups(result)).toBe(6);
    // The four Kilter sends share a grade and an instant, so the climb uuid picks b1.
    expect(result.period?.examples.map((example) => example.climbUuid)).toEqual(['tb-hard', 'tb-medium', 'b1']);
  });

  it('keeps a named board to its own setups, and the whole scope when a setup is named', async () => {
    const tension = await profileBenchmarksFor(twoBoards, { boardType: 'tension', month: '2026-11' }, twoBoards);
    expect(tension.period?.firstSends).toBe(2);
    expect(tension.period?.examples).toHaveLength(2);
    // Every Tension benchmark first sent in November: both grades completed then.
    expect(tension.period?.completedGrades).toEqual([20, 22]);
    const kilter = await profileBenchmarksFor(twoBoards, { boardType: 'kilter', month: '2026-11' }, twoBoards);
    expect(kilter.period).toMatchObject({ firstSends: 0, examples: [] });
    const named = await profileBenchmarksFor(
      twoBoards,
      { month: '2026-11', setup: { boardType: 'kilter', layoutId: 1, angle: 40 } },
      twoBoards,
    );
    expect(named.period?.firstSends).toBe(2);
    expect(named.setups.find((setup) => setup.boardType === 'tension')?.completedGradesInPeriod).toEqual([20, 22]);
  });

  it('has no period without a month or year', async () => {
    const result = await profileBenchmarksFor(twoBoards, {}, twoBoards);
    expect(result.period).toBeNull();
    expect(result.setups.every((setup) => setup.firstSendsInPeriod === 0)).toBe(true);
  });
});
