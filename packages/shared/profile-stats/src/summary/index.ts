// The Profile summary: pure builders over slim tick facts, shared by the
// `profileSummary` resolver, the share-card image route and the mobile logbook.

export {
  climbAngleKeyOf,
  climbKeyOf,
  isImportedTickOrigin,
  isSendStatus,
  type ProfileGradeRef,
  type ProfilePerspective,
  type ProfilePeriod,
  type ProfileSummaryScopeInput,
  type ProfileTickFact,
  type ProfileTickOrigin,
  type ProfileTickStatus,
} from './facts';
export {
  addDays,
  createLocalCalendar,
  isMonthKey,
  isoWeekStartOf,
  lastDateOfMonth,
  monthOfDate,
  resolveTimeZone,
  shiftMonth,
  tickLocalDate,
  yearOf,
  type LocalCalendar,
} from './month-bucket';
export { sessionKeyOf, type SessionKeySource } from './session-key';
export { compareTicks, prepareTicks, type PreparedTick } from './prepared-tick';
export {
  filterByBoard,
  filterByPeriod,
  monthsWithSends,
  resolveProfileScope,
  seriesMonthRange,
  type ResolvedProfileScope,
} from './scope';
export {
  buildAngleCounts,
  buildBoardCounts,
  buildTotals,
  hardestSendOf,
  type ProfileAngleCount,
  type ProfileBoardCount,
  type ProfileTotals,
} from './totals';
export { buildGradePyramid, type GradePyramidRow } from './grade-pyramid';
export { buildTopSends, TOP_SENDS_LIMIT, type ProfileTopSend } from './top-sends';
export { buildMonthSeries, type ProfileMonthEntry } from './month-series';
export {
  buildConsistency,
  buildWeekSeries,
  weekSeriesEndDate,
  WEEK_SERIES_WEEKS,
  type ProfileConsistency,
  type ProfileWeekEntry,
} from './week-series';
export {
  buildRecap,
  RECAP_MIN_SENDS,
  type ProfileRecap,
  type RecapKind,
  type RecapSession,
  type RecapTile,
} from './recap';
export {
  buildRecapPages,
  type RecapBenchmarksPage,
  type RecapMonthDays,
  type RecapPage,
  type RecapPageKind,
} from './recap-pages';
export { buildRecapWeeks, busiestDateOf, busiestRecapDay, type RecapBusiestDay, type RecapWeek } from './recap-weeks';
export {
  buildYearRecap,
  buildYearTopSends,
  YEAR_RECAP_TOP_CLIMBS,
  type ProfileYearRecap,
  type ProfileYearRecapResult,
  type YearRecapBoard,
  type YearRecapMonth,
} from './year-recap';
export {
  buildYearRecapPages,
  isYearRecapSoFar,
  yearRecapMonthBars,
  yearRecapWeeks,
  type YearRecapBusiestMonth,
  type YearRecapDays,
  type YearRecapMonthBar,
  type YearRecapPage,
  type YearRecapPageKind,
} from './year-recap-pages';
export { buildYearTopBoard, type YearRecapBoardShare, type YearRecapTopBoard } from './year-top-board';
export {
  buildYearBoardRing,
  fewerYearBoardRingRunnersUp,
  wholePercents,
  YEAR_BOARD_RING_GAP,
  YEAR_BOARD_RING_MIN_SHARE,
  YEAR_BOARD_RING_MIN_SWEEP,
  YEAR_BOARD_RING_RUNNERS_UP,
  type YearBoardRingOptions,
  type YearBoardRingSegment,
} from './year-board-ring';
export {
  buildHeroSentence,
  heroPeriodIsOver,
  type HeroSentence,
  type HeroSentenceKey,
  type HeroSentenceKind,
  type HeroSentenceParams,
} from './hero-sentence';
export { buildProfileSummary, type BuildProfileSummaryInput, type ProfileSummary } from './build-profile-summary';
export {
  benchmarkEntryOf,
  benchmarkFitsBoard,
  benchmarkKeyOf,
  benchmarkLayoutKeyOf,
  benchmarkSetupKeyOf,
  benchmarkWallsByLayout,
  indexBenchmarkList,
  type BenchmarkBoardFit,
  type BenchmarkListEntry,
  type BenchmarkSendFact,
  type BenchmarkSetupRef,
} from './benchmark-catalogue';
export {
  benchmarkFocusIndex,
  benchmarkGradeWindow,
  benchmarkTotals,
  closestBenchmarkGrade,
  mergeBenchmarkGradeRows,
  type BenchmarkGradeRow,
  type LabelledBenchmarkGradeRow,
} from './benchmark-grades';
export {
  buildProfileBenchmarks,
  isDateInBenchmarkPeriod,
  type BenchmarkPeriod,
  type BuildProfileBenchmarksInput,
  type ProfileBenchmarkExample,
  type ProfileBenchmarkPeriodSummary,
  type ProfileBenchmarks,
  type ProfileBenchmarkSetup,
} from './benchmarks';
export {
  buildRecapBenchmarks,
  RECAP_BENCHMARK_GRADE_LINES,
  type RecapBenchmarkExample,
  type RecapBenchmarkExampleFacts,
  type RecapBenchmarkGradeLine,
  type RecapBenchmarks,
  type RecapBenchmarksFacts,
  type RecapBenchmarksInput,
  type RecapBenchmarkSetupFacts,
} from './recap-benchmarks';
