import { benchmarkMarkKey, type BenchmarkMarkKey, type BenchmarkMarkSeed } from './plan-diff';

/**
 * One climb-angle's `board_climb_stats_history`, summarised: when it first
 * appears in any snapshot, and when it first appears as a REAL benchmark
 * (null when never: no row, or only NaN / zero rows).
 */
export type BenchmarkHistorySummary = BenchmarkMarkKey & {
  firstSeenAt: Date;
  firstRealAt: Date | null;
};

/**
 * How long after a board's first snapshot a row still counts as part of it. A
 * snapshot is written in one statement per board today, but older ones were
 * not always, so a day of slack keeps one slow snapshot from dating half the
 * board's list.
 */
export const FIRST_SNAPSHOT_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/**
 * Turn history summaries into the planner's first-run seeds for a board
 * seeded from history (Tension, MoonBoard).
 *
 * - A mark first real inside the board's first snapshot cannot be dated: seed
 *   `first-snapshot`, stored as baseline.
 * - A mark first real in a later snapshot: seed `dated` at that snapshot.
 * - A mark with no real history row gets no seed, so the planner dates it now.
 *   That is a release newer than the last snapshot (Tension's TB2 Spray marks
 *   of the week of 2026-11-30).
 *
 * The board's first snapshot is the earliest `firstSeenAt` among the summaries:
 * the earliest snapshot holding any of today's marked climbs. Benchmarks are
 * old, popular climbs, so that is the board's first snapshot in practice, and
 * it keeps the read to the marked climbs' rows instead of the whole board's
 * history.
 *
 * Returns undefined when there is no history at all: nothing can be dated, so
 * the first run must be a plain baseline rather than announce every mark.
 */
export function benchmarkSeedsFromHistory(
  summaries: readonly BenchmarkHistorySummary[],
): Map<string, BenchmarkMarkSeed> | undefined {
  if (summaries.length === 0) {
    return undefined;
  }
  let boardFirstSnapshotMs = Number.POSITIVE_INFINITY;
  for (const summary of summaries) {
    boardFirstSnapshotMs = Math.min(boardFirstSnapshotMs, summary.firstSeenAt.getTime());
  }
  const seeds = new Map<string, BenchmarkMarkSeed>();
  for (const summary of summaries) {
    if (summary.firstRealAt === null) {
      continue;
    }
    const inFirstSnapshot = summary.firstRealAt.getTime() < boardFirstSnapshotMs + FIRST_SNAPSHOT_TOLERANCE_MS;
    seeds.set(benchmarkMarkKey(summary), {
      kind: inFirstSnapshot ? 'first-snapshot' : 'dated',
      at: summary.firstRealAt,
    });
  }
  return seeds;
}
