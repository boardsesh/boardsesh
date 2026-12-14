import { climbKeyOf, compareCodePoints, isSendStatus } from './facts';
import { compareGradesHardestFirst, gradeOf } from './grade-scale';
import type { PreparedTick } from './prepared-tick';

/**
 * One grade of the pyramid on one board. `flashes` is the part of `sends` that
 * was flashed. Label it on its board's scale
 * (`formatGradeByDifficultyId(difficulty, format, boardType)`): MoonBoard reads
 * id 16 as 6A/V2 where every other board reads 6a/V3.
 */
export type GradePyramidRow = {
  difficulty: number;
  /** The board the row's sends are on, which decides how its grade reads. */
  boardType: string;
  sends: number;
  flashes: number;
};

/**
 * Sends per grade and board, hardest first, only grades with a send.
 *
 * Counts DISTINCT climbs per grade, exactly as `userProfileStats` does
 * (`count(distinct climb_uuid)` per board, layout and effective difficulty) and
 * as `buildAggregatedStackedBars` does on the client: a climb repeated five
 * times is one entry. A climb sent at two angles whose grades differ counts once
 * in each grade's row, so the rows can add up to more than `totals.sends`. A
 * climb counts as flashed in a row when one of its sends at that grade is a
 * flash. Ungraded sends have no row.
 *
 * With every board chosen a grade has one row per board, as
 * `userProfileStats` keeps one grade list per board and layout. Rows of two
 * boards never share a climb, so a renderer that wants one bar per label sums
 * the rows whose labels match in the climber's format, the way
 * `buildAggregatedStackedBars` builds one bar per label with a segment per
 * layout. Rows that read alike are adjacent in every format: at an equal id the
 * shared scale's rows come first, then MoonBoard's, which reads at or below them.
 */
export function buildGradePyramid(ticks: readonly PreparedTick[]): GradePyramidRow[] {
  const rows = new Map<string, { row: GradePyramidRow; sent: Set<string>; flashed: Set<string> }>();
  for (const { fact } of ticks) {
    const difficulty = gradeOf(fact);
    if (difficulty === null || !isSendStatus(fact.status)) {
      continue;
    }
    const rowKey = `${fact.boardType}\u0000${difficulty}`;
    let entry = rows.get(rowKey);
    if (!entry) {
      entry = {
        row: { difficulty, boardType: fact.boardType, sends: 0, flashes: 0 },
        sent: new Set<string>(),
        flashed: new Set<string>(),
      };
      rows.set(rowKey, entry);
    }
    entry.sent.add(climbKeyOf(fact));
    if (fact.status === 'flash') {
      entry.flashed.add(climbKeyOf(fact));
    }
  }
  return [...rows.values()]
    .map(({ row, sent, flashed }) => ({ ...row, sends: sent.size, flashes: flashed.size }))
    .sort(
      (left, right) => compareGradesHardestFirst(left, right) || compareCodePoints(left.boardType, right.boardType),
    );
}
