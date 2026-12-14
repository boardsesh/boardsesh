import { climbKeyOf, isSendStatus } from './facts';
import type { PreparedTick } from './prepared-tick';

/** One grade of the pyramid. `flashes` is the part of `sends` that was flashed. */
export type GradePyramidRow = {
  difficulty: number;
  sends: number;
  flashes: number;
};

/**
 * Sends per grade, hardest first, only grades with a send.
 *
 * Counts DISTINCT climbs per grade, exactly as `userProfileStats` does
 * (`count(distinct climb_uuid)` grouped by effective difficulty) and as
 * `buildAggregatedStackedBars` does on the client: a climb repeated five times
 * is one entry. A climb sent at two angles whose grades differ counts once in
 * each grade's row, so the rows can add up to more than `totals.sends`. A climb
 * counts as flashed in a row when one of its sends at that grade is a flash.
 * Ungraded sends have no row.
 */
export function buildGradePyramid(ticks: readonly PreparedTick[]): GradePyramidRow[] {
  const climbsByDifficulty = new Map<number, { sent: Set<string>; flashed: Set<string> }>();
  for (const { fact } of ticks) {
    if (fact.difficulty === null || !isSendStatus(fact.status)) {
      continue;
    }
    let climbs = climbsByDifficulty.get(fact.difficulty);
    if (!climbs) {
      climbs = { sent: new Set<string>(), flashed: new Set<string>() };
      climbsByDifficulty.set(fact.difficulty, climbs);
    }
    climbs.sent.add(climbKeyOf(fact));
    if (fact.status === 'flash') {
      climbs.flashed.add(climbKeyOf(fact));
    }
  }
  return [...climbsByDifficulty.entries()]
    .map(([difficulty, climbs]) => ({ difficulty, sends: climbs.sent.size, flashes: climbs.flashed.size }))
    .sort((left, right) => right.difficulty - left.difficulty);
}
