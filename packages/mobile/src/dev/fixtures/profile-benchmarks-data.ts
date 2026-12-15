// `profileBenchmarks` answers for the Benchmarks card and detail stories. Difficulty ids are the
// shared Aurora scale. In the default V format 10 to 12 all read V0 and share a row, and so do 18
// (6b) and 19 (6b+) as V4: a benchmark list has no "V4+" row.
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';

export type Setup = NonNullable<ProfileBenchmarksData['setup']>;
type Grade = ProfileBenchmarksData['grades'][number];

/** [difficulty id, done, total, completedOn] */
export type GradeSpec = readonly [number, number, number, string | null];

export function setupOf(boardType: string, layoutId: number, angle: number, done: number, total: number): Setup {
  return {
    boardType,
    layoutId,
    angle,
    benchmarkTerm: boardType === 'kilter' ? 'verified' : 'benchmark',
    sizeId: null,
    setIds: null,
    done,
    total,
    firstSendsInPeriod: 0,
    completedGradesInPeriod: [],
  };
}

export function answerOf(
  setup: Setup | null,
  setups: readonly Setup[],
  specs: readonly GradeSpec[],
): ProfileBenchmarksData {
  const grades: Grade[] = specs.map(([difficulty, done, total, completedOn]) => ({
    difficulty,
    done,
    total,
    completedOn,
  }));
  const done = grades.reduce((sum, grade) => sum + grade.done, 0);
  const total = grades.reduce((sum, grade) => sum + grade.total, 0);
  return {
    setup,
    setups: [...setups],
    grades,
    overall: { done, total },
    // The card picks its own closest grade on merged labels; the server's is not read.
    closest: null,
    period: null,
    timeZone: 'UTC',
  };
}

// V0 to V3 finished, 23 of 31 V4 (14 of 18 at 6b, 9 of 13 at 6b+) and a start on V5 and V6.
const KILTER_40_GRADES: readonly GradeSpec[] = [
  [10, 6, 6, '2026-02-11'],
  [11, 5, 5, '2026-02-11'],
  [12, 4, 4, '2026-03-02'],
  [13, 8, 8, '2026-04-19'],
  [14, 9, 9, '2026-05-06'],
  [15, 22, 22, '2026-07-23'],
  [16, 14, 14, '2026-09-30'],
  [17, 14, 14, '2026-10-14'],
  [18, 14, 18, null],
  [19, 9, 13, null],
  [20, 9, 23, null],
  [21, 8, 35, null],
  [22, 2, 30, null],
  [23, 0, 24, null],
  [24, 0, 20, null],
  [25, 0, 12, null],
  [26, 0, 10, null],
];

const KILTER_40 = setupOf('kilter', 1, 40, 124, 267);
const KILTER_45 = setupOf('kilter', 1, 45, 31, 233);
const KILTER_50 = setupOf('kilter', 1, 50, 4, 198);

/** Kilter Original at 40°: 23 of 31 V4 Verified climbs is the closest grade; V3 and below are done. */
export const BENCHMARKS_CLOSEST = answerOf(KILTER_40, [KILTER_40, KILTER_45, KILTER_50], KILTER_40_GRADES);

const TENSION_MIRROR_40 = setupOf('tension', 10, 40, 12, 100);

/** Tension Mirror at 40°: every V3 (6a and 6a+) benchmark sent and nothing else started, so the headline names V3. */
export const BENCHMARKS_ONE_COMPLETE = answerOf(
  TENSION_MIRROR_40,
  [TENSION_MIRROR_40],
  [
    [15, 0, 14, null],
    [16, 7, 7, '2026-11-06'],
    [17, 5, 5, '2026-11-20'],
    [18, 0, 21, null],
    [19, 0, 18, null],
    [20, 0, 35, null],
  ],
);

const KILTER_40_FIRST = setupOf('kilter', 1, 40, 1, 267);

/** One send ever, a 6c V5 at Kilter Original 40°: "1 of 58" (6c and 6c+) is the closest grade. */
export const BENCHMARKS_ONLY_ONE = answerOf(
  KILTER_40_FIRST,
  [KILTER_40_FIRST],
  KILTER_40_GRADES.map(([difficulty, , total]) => [difficulty, difficulty === 20 ? 1 : 0, total, null] as const),
);

/** A board with no benchmark list, or no send on one: no setup comes back and the card hides. */
export const BENCHMARKS_NO_LIST = answerOf(null, [], []);
