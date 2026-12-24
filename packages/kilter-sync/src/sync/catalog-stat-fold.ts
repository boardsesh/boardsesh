import { sanitizeFirstAscent } from '@boardsesh/sync-runtime';

import type { KilterCatalogStat } from '../api/kilter-rest';
import { guardDifficulty } from './catalog-parse';
import { correctGripsQualityAverage } from './quality-scale';

// Mutable per-(canonical, angle) stat accumulator. kilterCount is summed across
// every source UUID that resolves to the canonical; the display fields are
// taken only from the canonical climb's own stat row (Kilter wins for
// Kilter-origin canonicals). Re-running recomputes the same sum → idempotent.
export type StatAccum = {
  canonicalUuid: string;
  angle: number;
  kilterCount: number;
  displayDifficulty: number | null;
  difficultyAverage: number | null;
  qualityAverage: number | null;
  faUsername: string | null;
  faAt: string | null;
  // True once the canonical climb's OWN Grips stat row has set the display
  // fields. Until then a fingerprint-merged duplicate's row may fill them, so a
  // climb folded onto an aurora-origin canonical still contributes a grade.
  hasOwnRowStats: boolean;
};

export function catalogStatSourceKey(stat: KilterCatalogStat): string {
  return `${stat.climbUuid.toLowerCase()}|${stat.angle}`;
}

/**
 * Fold one Grips (climb, angle) stat row into the per-(canonical, angle)
 * accumulator. `kilterCount` sums ascents across every source UUID that
 * resolves to the canonical. Display fields (grade/quality/FA) prefer the
 * canonical's OWN Grips row (authoritative — overwrites); when the canonical
 * has no own row (a purely aurora-origin canonical that a Grips climb merged
 * onto by fingerprint) a merged duplicate fills the still-null fields so the
 * climb still shows a grade instead of NULL. Re-running over the same stats
 * recomputes the same totals → idempotent. Exported for unit testing.
 */
export function foldCatalogStat(
  accumByKey: Map<string, StatAccum>,
  stat: KilterCatalogStat,
  canonicalUuid: string,
): void {
  const key = `${canonicalUuid}|${stat.angle}`;
  let accum = accumByKey.get(key);
  if (!accum) {
    accum = {
      canonicalUuid,
      angle: stat.angle,
      kilterCount: 0,
      displayDifficulty: null,
      difficultyAverage: null,
      qualityAverage: null,
      faUsername: null,
      faAt: null,
      hasOwnRowStats: false,
    };
    accumByKey.set(key, accum);
  }
  accum.kilterCount += stat.ascentCount;
  // Kilter Grips' qualityAverage is ALREADY on the 1-5 scale (Kilter migrated
  // its legacy 1-3 ratings to 1-5 itself), so we store it verbatim —
  // correctGripsQualityAverage only guards against non-ratings (≤0 / >5 → null).
  // Do NOT rescale it: an earlier 2q−1 "correction" double-converted every
  // climb rated ≥3 up to 5 stars (see quality-scale.ts).
  const incomingQuality = correctGripsQualityAverage(stat.qualityAverage);
  // Difficulty ingest guard: id 1 doesn't exist and 0 is a "no data" sentinel
  // (valid grade ids are ~10-33), so treat anything ≤ 1 as "no grade" → null.
  const incomingDisplayDifficulty = guardDifficulty(stat.currentDifficultyId ?? stat.difficultyAverage);
  const incomingDifficultyAverage = guardDifficulty(stat.difficultyAverage);
  // Guard against impossible upstream fa_at values (future/pre-2016 dates)
  // before they reach either branch below — see sanitizeFirstAscent for why
  // nulling (not clamping) is correct here.
  const { faUsername: sanitizedFaUsername, faAt: sanitizedFaAt } = sanitizeFirstAscent({
    faUsername: stat.faUsername,
    faAt: stat.faAt,
  });
  const isCanonicalOwnRow = stat.climbUuid.toLowerCase() === canonicalUuid.toLowerCase();
  if (isCanonicalOwnRow) {
    // The canonical's own Grips row is authoritative — overwrite.
    accum.displayDifficulty = incomingDisplayDifficulty;
    accum.difficultyAverage = incomingDifficultyAverage;
    accum.qualityAverage = incomingQuality;
    accum.faUsername = sanitizedFaUsername;
    accum.faAt = sanitizedFaAt;
    accum.hasOwnRowStats = true;
  } else if (!accum.hasOwnRowStats) {
    // Fingerprint-merged duplicate: fill only the fields the canonical hasn't
    // supplied yet, so a climb folded onto an aurora-origin canonical (no own
    // Grips row) still contributes a grade/quality instead of NULL.
    if (accum.displayDifficulty == null) {
      accum.displayDifficulty = incomingDisplayDifficulty;
    }
    if (accum.difficultyAverage == null) {
      accum.difficultyAverage = incomingDifficultyAverage;
    }
    if (accum.qualityAverage == null) {
      accum.qualityAverage = incomingQuality;
    }
    if (accum.faUsername == null) {
      accum.faUsername = sanitizedFaUsername;
    }
    if (accum.faAt == null) {
      accum.faAt = sanitizedFaAt;
    }
  }
}

/**
 * Whether a per-(canonical, angle) accumulator carries no real information at
 * all: zero ascents and nothing (grade, quality, first-ascent) to display.
 * Grips reports a stat row for every angle a layout supports, including ones
 * nobody has actually climbed — those rows are already guarded to NULL
 * displayDifficulty/qualityAverage (see guardDifficulty / correctGripsQualityAverage),
 * but without this check they'd still produce an all-null board_climb_stats
 * INSERT: a phantom row for a (climb, angle) pair nobody has climbed (issue
 * #3522). A row with a real grade but 0 ascents (freshly set, unclimbed) or
 * real ascents but no grade yet is NOT empty and must still be written — only
 * skip the case where every field is genuinely absent. Pure + exported for
 * unit testing.
 */
export function shouldSkipEmptyCatalogStat(accum: StatAccum): boolean {
  return (
    accum.kilterCount === 0 &&
    accum.displayDifficulty == null &&
    accum.difficultyAverage == null &&
    accum.qualityAverage == null &&
    accum.faUsername == null &&
    accum.faAt == null
  );
}
