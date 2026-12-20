import type { ClimbSearchInput } from '@boardsesh/shared-schema';

// The SQLite grade expressions the on-device climb search filters and sorts on.
// Each mirrors a server expression in packages/db/src/queries/climbs/, so an
// offline search returns the same rows in the same order as an online one.

/**
 * The rounded grade id a climb is filtered on (and, under the Boardsesh source,
 * sorted on). Mirrors `gradeValueSql` in
 * packages/db/src/queries/climbs/create-climb-filters.ts (issues #5643, #5752,
 * #5753): UPSTREAM (and an omitted source) reads display_difficulty first and falls
 * back to the Boardsesh grade; BOARDSESH reads the Boardsesh grade first — the
 * value a row is labelled with when Boardsesh grades are on — and falls back to
 * display_difficulty.
 *
 * `displayDifficulty` is the effective-stats reader, so this composes with
 * cross-angle; `g` is the grades join, which follows whichever stats row won.
 */
export function gradeValueSql(displayDifficulty: string, gradeSource: ClimbSearchInput['gradeSource']): string {
  const boardseshGrade = 'COALESCE(g.universal_grade, g.local_grade)';
  // A `setter_only` grade is never shown on a row (`resolveBoardseshDifficulty`
  // falls back to the upstream grade), so the Boardsesh source skips it too. The
  // upstream branch keeps its fallback exactly as it was.
  const shownBoardseshGrade = `CASE WHEN g.confidence = 'setter_only' THEN NULL ELSE ${boardseshGrade} END`;
  const coalesced =
    gradeSource === 'BOARDSESH'
      ? `COALESCE(${shownBoardseshGrade}, ${displayDifficulty})`
      : `COALESCE(${displayDifficulty}, ${boardseshGrade})`;
  return `CAST(ROUND(${coalesced}) AS INTEGER)`;
}

/**
 * The Boardsesh grade a MoonBoard row is labelled with when Moon has no grade at
 * this angle (`resolveDisplayGrade`'s `fillMissingGrade`), or NULL for any other
 * row, so the upstream difficulty sort places an `≈V8` among the V8s rather than
 * with the ungraded climbs. Reads `g`'s own board type, so it holds for the
 * Climbs search and a playlist view alike. Mirrors `moonboardEstimateSortSql` in
 * packages/db/src/queries/climbs/sort-expressions.ts.
 */
export function moonboardEstimateSortSql(): string {
  return `CASE WHEN g.board_type = 'moonboard' AND (g.confidence IS NULL OR g.confidence <> 'setter_only')
    THEN COALESCE(g.universal_grade, g.local_grade) END`;
}
