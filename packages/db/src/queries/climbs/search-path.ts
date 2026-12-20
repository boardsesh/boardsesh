export type StatsDrivenSort = 'ascents' | 'quality';

export function getStatsDrivenSort(sortBy: string, sortOrder: 'asc' | 'desc'): StatsDrivenSort | null {
  if (sortOrder !== 'desc') {
    return null;
  }
  if (sortBy === 'ascents' || sortBy === 'quality') {
    return sortBy;
  }
  return null;
}

/**
 * Three search paths, distinguished by post-statsDriven behavior:
 *   - 'standard-only'              — skip statsDriven entirely (LEFT JOIN path)
 *   - 'stats-driven-only'          — run statsDriven; whatever it returns is final
 *   - 'stats-driven-with-fallback' — run statsDriven; if partial page, retry via
 *                                    standardSearch to surface stats-less climbs
 */
export type SearchPath = 'standard-only' | 'stats-driven-only' | 'stats-driven-with-fallback';

/**
 * Pure routing decision for `searchClimbs`. Exported for unit testing — exercising
 * each branch via SQL integration tests would require seeded data and is brittle
 * compared to direct assertions on the routing logic.
 *
 * Decision tree:
 *   - non-indexed sort      → standard-only
 *   - cross-angle stats     → standard-only (the stats-driven INNER JOIN at the browsed
 *                             angle is precisely what hides the climbs cross-angle exists
 *                             to surface, so the whole fast path is bypassed — issue #5405)
 *   - drafts query          → standard-only (drafts have no stats rows)
 *   - projectsOnly          → standard-only (the user explicitly wants stats-less climbs)
 *   - routesOnly            → standard-only (routes are few + often unclimbed; the stats path drops them)
 *   - hasStatsFilters       → stats-driven-only (a stats predicate can't be satisfied through the
 *                             LEFT JOIN either, so a fallback would return nothing new)
 *   - otherwise             → stats-driven-with-fallback (any page — see issue #1971)
 *
 * `hasStatsFilters` is `filters.hasRequiredStatsFilters()`, NOT
 * `filters.getClimbStatsConditions().length > 0` — it deliberately excludes the
 * grade-range filter, which can now be satisfied by a climb with a
 * board_climb_grades row but no board_climb_stats row at this angle (a MoonBoard
 * wide angle, or an unclimbed angle with a published cross-angle estimate). The
 * INNER JOIN this flag forces would drop exactly those climbs before the WHERE
 * clause's Boardsesh-grade fallback ever runs, so a grade-range-only filter must
 * fall through to `stats-driven-with-fallback` (or `standard-only`) instead.
 *
 * An angle-bound search WITHOUT cross-angle needs no branch of its own. Its
 * browsed-angle restriction (issue #5642) is one more predicate in
 * `getClimbWhereConditions`, and its stats arm is the browsed-angle row-presence
 * probe — always true under the stats-driven INNER JOIN. So the stats-driven
 * pages are exactly what they were, the fallback applies the same WHERE and only
 * loses the stats-less climbs set at other angles, and its stats-having prefix
 * still lines up with the stats-driven pages row for row.
 */
export function chooseSearchPath(input: {
  statsDrivenSort: StatsDrivenSort | null;
  crossAngle: boolean;
  isDraftsQuery: boolean;
  projectsOnly: boolean;
  routesOnly: boolean;
  hasStatsFilters: boolean;
}): SearchPath {
  if (!input.statsDrivenSort) {
    return 'standard-only';
  }
  // Before every other branch, and in particular before the hasStatsFilters one
  // below: a grade or ascent filter under cross-angle is evaluated against the
  // effective row, which only the LEFT JOIN path can see. Routing it to
  // stats-driven-only would keep the bug alive behind exactly the filters a
  // climber reaches for when the unfiltered list looks too short.
  if (input.crossAngle) {
    return 'standard-only';
  }
  if (input.isDraftsQuery) {
    return 'standard-only';
  }
  if (input.projectsOnly) {
    return 'standard-only';
  }
  // Routes (frames_count > 1) are a small, frequently-unclimbed set. The
  // stats-driven path INNER JOINs board_climb_stats at the angle, which drops
  // routes with no stats row — the count query still counts them, so the list
  // comes back empty while the count says e.g. 66. Force the LEFT JOIN path so
  // unclimbed routes surface; the tiny routes dataset makes the index plan moot.
  if (input.routesOnly) {
    return 'standard-only';
  }
  // Stats filters that genuinely require a real board_climb_stats row (minAscents,
  // quality, accuracy, benchmarks — NOT grade range, see the doc comment above)
  // exclude stats-less climbs from the LEFT JOIN path too, so a fallback would
  // return nothing new and just double the query count. countClimbs applies the
  // same conditions, so the count and the list already agree on this branch.
  if (input.hasStatsFilters) {
    return 'stats-driven-only';
  }
  return 'stats-driven-with-fallback';
}
