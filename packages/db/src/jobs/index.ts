/**
 * Long-running data jobs, runnable from a CLI (`packages/db/scripts/`) or from
 * the background worker's batch families (`packages/backend/src/workers/families/`).
 * Nothing here reads `process.env`, loads dotenv or exits the process.
 */
export * from './types';
export { boundedRead, boundedWrite } from './bounded-statements';
export {
  runRefreshRecommendations,
  describeBandFailure,
  refreshCohortPlaylistBand,
  posthogConfigFromEnvironment,
  POSTHOG_DEFAULT_HOST,
  POSTHOG_DEFAULT_PROJECT_ID,
  type PosthogQueryConfig,
  type RefreshRecommendationsOptions,
  type RefreshRecommendationsResult,
  type SendStatsOutcome,
} from './refresh-recommendations';
export { type NewBenchmarkPlaylistsResult } from './new-benchmark-playlists';
export {
  refreshBenchmarkMarks,
  HISTORY_SEEDED_BENCHMARK_BOARDS,
  type BenchmarkMarksBoardResult,
  type RefreshBenchmarkMarksOptions,
} from './benchmark-marks';
export {
  runRefreshHoldFeatures,
  type RefreshHoldFeaturesOptions,
  type RefreshHoldFeaturesParams,
  type RefreshHoldFeaturesResult,
} from './refresh-hold-features';
export {
  runRefreshClimbGrades,
  GradeGatesFailedError,
  type PublishedBoardResult,
  type RefreshClimbGradesOptions,
  type RefreshClimbGradesParams,
  type RefreshClimbGradesResult,
} from './refresh-climb-grades';
export {
  runRefreshClimbNeighbors,
  ClimbNeighborsInterruptedError,
  CLIMB_NEIGHBOR_BOARDS,
  isGapRefillDay,
  orderBoardsByClimbCount,
  type ClimbNeighborRefreshResult,
  type RefreshClimbNeighborsOptions,
  type RefreshClimbNeighborsParams,
  type RefreshClimbNeighborsResult,
} from './refresh-climb-neighbors';
export {
  runRefreshClimbTrending,
  TRENDING_BOARDS,
  type ClimbTrendingBoardResult,
  type RefreshClimbTrendingOptions,
} from './refresh-climb-trending';
export {
  runMoonboardAngleEstimates,
  MoonboardFitUnusableError,
  MOONBOARD_BOARD_TYPE,
  MOONBOARD_ANGLE_MAX_BAND_HALF_WIDTH,
  parseMoonboardAngleEstimateFlags,
  type MoonboardAngleEstimateFlags,
  type RefreshMoonboardAngleEstimatesOptions,
  type RefreshMoonboardAngleEstimatesParams,
  type RefreshMoonboardAngleEstimatesResult,
} from './refresh-moonboard-angle-estimates';
export {
  runMoonboardWideAngleEstimates,
  MOONBOARD_WIDE_ANGLE_MODEL_VERSION,
  type RefreshMoonboardWideAngleEstimatesOptions,
  type RefreshMoonboardWideAngleEstimatesParams,
  type RefreshMoonboardWideAngleEstimatesResult,
} from './refresh-moonboard-wide-angle-estimates';
// Weekly spray-wall health roll-up (issue #6062): read-only aggregates for
// the backend's `Spray Wall Health Weekly` event.
export {
  computeSprayWallHealth,
  foldSprayWallHealth,
  resolveHealthWeek,
  SprayWallHealthInputError,
  type ComputeSprayWallHealthOptions,
  type SprayWallHealthMetrics,
  type SprayWallHealthRows,
  type SprayWallHealthRun,
  type SprayWallRosterRow,
} from './spray-wall-health';
