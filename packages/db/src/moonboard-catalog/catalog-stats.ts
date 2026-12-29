import type { boardClimbStats } from '../schema/boards/unified.js';
import { statsBatchKey, type MappedCatalogClimbStats } from './catalog-helpers.js';

type StatsRow = typeof boardClimbStats.$inferInsert;

/** The board_climb_stats row one graded angle of a catalog problem stages. */
export function catalogStatsRow(uuid: string, stat: MappedCatalogClimbStats, upstreamSyncedAt: string): StatsRow {
  return {
    boardType: 'moonboard',
    climbUuid: uuid,
    angle: stat.angle,
    displayDifficulty: stat.difficultyId ?? null,
    benchmarkDifficulty: stat.isBenchmark && stat.difficultyId !== undefined ? stat.difficultyId : null,
    // MoonBoard's community-repeat count is this board's upstream source.
    // Seed the total too (a fresh row has no Boardsesh ticks yet); the tick
    // recompute later adds boardsesh_ascensionist_count on top of upstream.
    upstreamAscensionistCount: stat.ascensionistCount,
    ascensionistCount: stat.ascensionistCount,
    // Sources difficulty_average from the community's userGrade instead of
    // duplicating the setter's grade, so MoonBoard gets a genuine (if
    // catalog-snapshot) crowd-mean-like signal. See userDifficultyId's
    // doc comment in catalog-helpers.ts.
    difficultyAverage: stat.userDifficultyId ?? stat.difficultyId ?? null,
    qualityAverage: stat.qualityAverage,
    // The manufacturer average also seeds upstream_quality_average (the
    // blend's upstream term). On a fresh INSERT quality_average == this
    // value because no Boardsesh votes exist yet; on conflict it re-blends.
    upstreamQualityAverage: stat.qualityAverage,
    qualityNormalized: true,
    faUsername: null,
    faAt: null,
    // MoonBoard catalog import is this board's upstream stats source.
    upstreamSyncedAt,
  };
}

/**
 * Benchmarks that a folded duplicate holds at an angle the winner does not.
 *
 * Same-hold problems fold onto one climb, and the strongest problem owns its
 * stats (isBetterCatalogClimb). MoonBoard publishes some benchmarks as separate
 * problems with the same holds. "BLACK TIP 25°" is the 25° benchmark (6,623
 * repeats); "Black Tip" is the 40° benchmark (24,196 repeats) with an ordinary
 * 25° grade (44 repeats). "Black Tip" wins, so without this the climb lost its
 * 25° benchmark. A loser's ordinary angles are still dropped.
 *
 * A loser whose community grade has no mapping is left out, since the daily
 * grade check only covers winners. If the benchmark problem is later withdrawn,
 * the winner's ordinary row returns with the benchmark's upstream count, because
 * board-writes never lowers that count.
 */
export class FoldedBenchmarks {
  private readonly best = new Map<string, StatsRow>();

  /** Offer every contender's rows, winner or loser, in file order. */
  offer(stat: MappedCatalogClimbStats, row: StatsRow): void {
    if (
      row.benchmarkDifficulty === null ||
      row.benchmarkDifficulty === undefined ||
      stat.userDifficultyId === undefined
    ) {
      return;
    }
    const key = statsBatchKey(row.climbUuid, row.angle);
    const current = this.best.get(key);
    // More repeats wins; a tie keeps the first, so a re-run is deterministic.
    if (!current || (row.upstreamAscensionistCount ?? 0) > (current.upstreamAscensionistCount ?? 0)) {
      this.best.set(key, row);
    }
  }

  /** The winners' rows, with a benchmark row wherever the winner has none. */
  apply(winners: Map<string, StatsRow>, climbUuids: Set<string>): StatsRow[] {
    const rows = new Map(winners);
    for (const [key, row] of this.best) {
      const winner = rows.get(key);
      if (climbUuids.has(row.climbUuid) && (winner?.benchmarkDifficulty ?? null) === null) {
        rows.set(key, row);
      }
    }
    return [...rows.values()];
  }
}
