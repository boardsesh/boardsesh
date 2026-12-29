import test from 'node:test';
import assert from 'node:assert/strict';
import { stageCatalogBatch } from '../batch.js';
import type {
  ExistingCatalogClimb,
  MoonBoardCatalogConfiguration,
  MoonBoardCatalogProblem,
} from '../catalog-helpers.js';

// Same shape as MoonBoard's own pair: "Black Tip" is the 40° benchmark with an
// ordinary 25° grade, and "BLACK TIP 25°" is a separate problem with the same
// holds that is the 25° benchmark.
function config(angle: number, grade: string, repeats: number, isBenchmark: boolean): MoonBoardCatalogConfiguration {
  return {
    apiId: 1,
    grade,
    userGrade: grade,
    userRating: 4,
    isBenchmark,
    configuration: `${angle}°`,
    repeats,
    dateDeleted: null,
  };
}

function problem(id: number, name: string, configurations: MoonBoardCatalogConfiguration[]): MoonBoardCatalogProblem {
  return {
    id,
    name,
    setter: 'A Setter',
    setbyId: 'setter-id',
    climbMethod: 'Any marked holds',
    moves: 's~K1~|r~E10~|e~I18~',
    holdsetup: 15,
    dateInserted: '2018-01-01T00:00:00.000',
    dateDeleted: null,
    Active: true,
    configurations,
  };
}

function stage(problems: MoonBoardCatalogProblem[]) {
  return stageCatalogBatch({
    problems,
    layoutId: 4,
    existingIndex: new Map<string, ExistingCatalogClimb[]>(),
    existingClimbUuids: new Set<string>(),
    canonicalByAlias: new Map<string, string>(),
    upstreamSyncedAt: '2026-01-01T00:00:00.000Z',
    onWarning: () => {},
  });
}

function byAngle(stats: ReturnType<typeof stage>['stats']) {
  return Object.fromEntries(stats.map((row) => [row.angle, row]));
}

const original = problem(308548, 'Black Tip', [config(40, '6A+', 24196, true), config(25, '5+', 44, false)]);
const benchmark25 = problem(323596, 'BLACK TIP 25°', [config(25, '5+', 6623, true)]);

void test("a folded duplicate's benchmark replaces the winner's ordinary grade at that angle", () => {
  for (const order of [
    [original, benchmark25],
    [benchmark25, original],
  ]) {
    const { climbs, stats } = stage(order);
    assert.equal(climbs.length, 1);
    assert.equal(climbs[0].name, 'Black Tip');
    const rows = byAngle(stats);
    assert.deepEqual(
      Object.keys(rows)
        .map(Number)
        .sort((a, b) => a - b),
      [25, 40],
    );
    assert.notEqual(rows[25].benchmarkDifficulty, null);
    assert.equal(rows[25].upstreamAscensionistCount, 6623);
    assert.equal(rows[25].climbUuid, climbs[0].uuid);
    assert.notEqual(rows[40].benchmarkDifficulty, null);
    assert.equal(rows[40].upstreamAscensionistCount, 24196);
  }
});

void test("a folded duplicate's benchmark is added at an angle the winner isn't graded at", () => {
  const fortyOnly = problem(315246, 'SHOULDER MAN EASY', [config(40, '7B', 1304, true)]);
  const twentyFive = problem(325344, 'Shoulder Man 25° Hard', [config(25, '7A', 120, true)]);
  const rows = byAngle(stage([twentyFive, fortyOnly]).stats);
  assert.deepEqual(
    Object.keys(rows)
      .map(Number)
      .sort((a, b) => a - b),
    [25, 40],
  );
  assert.notEqual(rows[25].benchmarkDifficulty, null);
  assert.equal(rows[25].upstreamAscensionistCount, 120);
});

void test("the winner's own benchmark is kept over a loser's benchmark at the same angle", () => {
  const winner = problem(1, 'Winner', [config(40, '6B', 9000, true)]);
  const loser = problem(2, 'Loser', [config(40, '6C', 8000, true)]);
  const rows = byAngle(stage([loser, winner]).stats);
  assert.equal(rows[40].upstreamAscensionistCount, 9000);
});

void test('among several losing benchmarks at one angle, more repeats wins in either order', () => {
  const winner = problem(1, 'Winner', [config(40, '6B', 9000, true)]);
  const small = problem(2, 'Small 25°', [config(25, '5+', 100, true)]);
  const large = problem(3, 'Large 25°', [config(25, '6A', 700, true)]);
  for (const order of [
    [winner, small, large],
    [large, winner, small],
  ]) {
    assert.equal(byAngle(stage(order).stats)[25].upstreamAscensionistCount, 700);
  }
});

void test("a loser's ordinary grades never replace or add to the winner's", () => {
  const winner = problem(1, 'Winner', [config(40, '6B', 9000, true)]);
  const loser = problem(2, 'Loser', [config(25, '5+', 3000, false), config(40, '6C', 4000, false)]);
  const { stats } = stage([loser, winner]);
  assert.deepEqual(
    stats.map((row) => [row.angle, row.upstreamAscensionistCount]),
    [[40, 9000]],
  );
});
