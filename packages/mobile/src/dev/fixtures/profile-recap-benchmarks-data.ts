// `profileBenchmarks` answers asked with a recap's month or year, for the recap stories' benchmarks
// page. Every count and climb name is invented. The Kilter climbs draw the story climbs' frames on
// the story board; the Tension ones are hold sets put together from real Tension Board 2 Mirror
// placements (layout 10, both hold sets) so the art reads as a Tension board.
import type { ProfileBenchmarksData } from '@boardsesh/graphql/operations';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';
import { answerOf, setupOf, type GradeSpec, type Setup } from './profile-benchmarks-data';

type Example = NonNullable<ProfileBenchmarksData['period']>['examples'][number];

const TENSION_MIRROR = { layoutId: 10, sizeId: 6, setIds: [12, 13] };
const KILTER_ORIGINAL = {
  layoutId: STORY_BOARD.layoutId,
  sizeId: STORY_BOARD.sizeId,
  setIds: STORY_BOARD.setIds.split(',').map(Number),
};

const TENSION_FRAMES = [
  'p579r8p702r8p319r5p446r5p606r6p715r6p571r6p452r6p557r7',
  'p546r8p590r8p461r5p338r6p441r6p363r6p325r7',
  'p428r8p567r5p470r6p575r6p716r6p309r6p474r7',
];

function inPeriod(setup: Setup, firstSends: number, completed: number[] = []): Setup {
  return { ...setup, firstSendsInPeriod: firstSends, completedGradesInPeriod: completed };
}

function tensionExample(index: number, name: string, difficulty: number, date: string): Example {
  return {
    boardType: 'tension',
    layoutId: TENSION_MIRROR.layoutId,
    climbUuid: `story-tension-benchmark-${index}`,
    climbName: name,
    angle: 40,
    difficulty,
    status: 'send',
    climbedAt: `${date}T18:30:00.000Z`,
    date,
    frames: TENSION_FRAMES[index],
    renderBoard: TENSION_MIRROR,
  };
}

function kilterExample(index: number, name: string, difficulty: number, date: string): Example {
  return {
    boardType: 'kilter',
    layoutId: KILTER_ORIGINAL.layoutId,
    climbUuid: `story-kilter-benchmark-${index}`,
    climbName: name,
    angle: 40,
    difficulty,
    status: index === 0 ? 'flash' : 'send',
    climbedAt: `${date}T19:00:00.000Z`,
    date,
    frames: STORY_CLIMBS[index]?.frames ?? null,
    renderBoard: KILTER_ORIGINAL,
  };
}

/** The answer with its period filled the way the server fills it: first sends summed over the setups. */
function withPeriod(
  answer: ProfileBenchmarksData,
  period: { month: string } | { year: number },
  examples: Example[],
): ProfileBenchmarksData {
  return {
    ...answer,
    period: {
      month: 'month' in period ? period.month : null,
      year: 'year' in period ? period.year : null,
      firstSends: answer.setups.reduce((sum, setup) => sum + setup.firstSendsInPeriod, 0),
      examples,
      completedGrades: answer.setup?.completedGradesInPeriod ?? [],
    },
  };
}

// Kilter Original at 40°: V0 to V3 done before the period, 23 of 31 V4 and a start on V5 and V6.
const KILTER_GRADES: readonly GradeSpec[] = [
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
];

/**
 * December for a Kilter climber who also climbs a Tension Board: every Kilter send was a repeat,
 * and two Tension benchmarks went for the first time. The page reads "benchmarks", names both
 * climbs on the Tension board, and counts the Tension setup's all-time total.
 */
export const RECAP_BENCHMARKS_TENSION_DECEMBER = withPeriod(
  answerOf(
    setupOf('kilter', 1, 40, 124, 267),
    [setupOf('kilter', 1, 40, 124, 267), inPeriod(setupOf('tension', 10, 40, 14, 212), 2)],
    KILTER_GRADES,
  ),
  { month: '2026-12' },
  [tensionExample(0, 'Slate Ladder', 20, '2026-12-09'), tensionExample(1, 'Low Tide', 18, '2026-12-04')],
);

// The same Kilter setup in December: the last 6a+ (V3) went on 3 December, its 6a ones in October.
const KILTER_DECEMBER_GRADES: readonly GradeSpec[] = KILTER_GRADES.map(([difficulty, done, total, completedOn]) =>
  difficulty === 17 ? [difficulty, done, total, '2026-12-03'] : [difficulty, done, total, completedOn],
);

/**
 * December on Kilter alone: four Verified climbs first sent over two angles, every V3 Verified
 * climb at 40° finished (its 6a ones in October, the last 6a+ in December), and three climbs.
 */
export const RECAP_BENCHMARKS_KILTER_DECEMBER = withPeriod(
  answerOf(
    inPeriod(setupOf('kilter', 1, 40, 127, 267), 3, [17]),
    [inPeriod(setupOf('kilter', 1, 40, 127, 267), 3, [17]), inPeriod(setupOf('kilter', 1, 45, 31, 233), 1)],
    KILTER_DECEMBER_GRADES,
  ),
  { month: '2026-12' },
  [
    kilterExample(0, 'Night Shift', 20, '2026-12-11'),
    kilterExample(1, 'Bramble', 19, '2026-12-06'),
    kilterExample(4, 'Static Line', 17, '2026-12-03'),
  ],
);

// Kilter Original at 40° over 2026: V1, V2 and V4 finished in the year (V4's 6b in March, 6b+ in August).
const KILTER_YEAR_GRADES: readonly GradeSpec[] = [
  [10, 6, 6, '2025-11-02'],
  [11, 5, 5, '2025-11-02'],
  [12, 4, 4, '2025-12-14'],
  [13, 8, 8, '2026-01-20'],
  [14, 9, 9, '2026-02-08'],
  [15, 22, 22, '2026-04-17'],
  [16, 14, 14, '2025-12-30'],
  [17, 14, 14, '2025-12-30'],
  [18, 18, 18, '2026-03-12'],
  [19, 13, 13, '2026-08-21'],
  [20, 12, 23, null],
  [21, 8, 35, null],
  [22, 3, 30, null],
];

/**
 * 2026 on Kilter and Tension: 50 benchmarks first sent, three grades finished on the Kilter and
 * every V3 benchmark on the Tension, so the page names three and counts one more.
 */
export const RECAP_BENCHMARKS_YEAR = withPeriod(
  answerOf(
    inPeriod(setupOf('kilter', 1, 40, 133, 260), 41, [13, 14, 15, 18, 19]),
    [
      inPeriod(setupOf('kilter', 1, 40, 133, 260), 41, [13, 14, 15, 18, 19]),
      inPeriod(setupOf('tension', 10, 40, 14, 212), 9, [16, 17]),
    ],
    KILTER_YEAR_GRADES,
  ),
  { year: 2026 },
  [
    kilterExample(0, 'Night Shift', 21, '2026-10-02'),
    tensionExample(2, 'Kestrel', 20, '2026-06-14'),
    kilterExample(1, 'Bramble', 20, '2026-03-12'),
  ],
);

/** December with repeats only: nothing first sent, so the story has no benchmarks page. */
export const RECAP_BENCHMARKS_NONE = withPeriod(
  answerOf(setupOf('kilter', 1, 40, 124, 267), [setupOf('kilter', 1, 40, 124, 267)], KILTER_GRADES),
  { month: '2026-12' },
  [],
);
