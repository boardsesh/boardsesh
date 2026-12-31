// @boardsesh/profile-stats — renderer-agnostic climbing-stats aggregation for
// the web "You" page and the mobile profile screen. Pure TS: no React, no
// theme, no DOM. Chart output is keyed (gradeKey / layoutKey / flash|redpoint)
// with display labels but no colors; each platform resolves colors itself.

export * from './types';
export {
  filterLogbookByTimeframe,
  buildAggregatedStackedBars,
  buildWeeklyBars,
  buildFlashRedpointBars,
  buildAggregatedFlashRedpointBars,
  buildVPointsTimeline,
  buildStatisticsSummary,
  buildActivityHeatmap,
  getComparisonWindows,
  buildPeriodComparison,
} from './chart-builders';
export { buildCountAxisScale, DEFAULT_MAX_COUNT_AXIS_SECTIONS, type CountAxisScale } from './count-axis';
export { difficultyMapping, getDifficultyMapping, sortGrades } from './grade-mapping';
export {
  BOARD_TYPES,
  BOARD_FILTER_TYPES,
  LAYOUT_ORDER,
  getLayoutKey,
  getLayoutDisplayName,
  buildLayoutNameLookup,
  parseLayoutKey,
  sortLayoutKeys,
  mainBoardTypeOf,
} from './layouts';
export {
  buildGradeDotStrip,
  gradeDotStripOf,
  GRADE_DOT_STRIP_SEND_LIMIT,
  type RawGradeDotColumn,
  type RawGradeDotStrip,
} from './grade-dot-strip';
export {
  parseTickTime,
  tickTimeMs,
  formatTickRelativeTime,
  formatTickAbsoluteTime,
  setRelativeTimeLocale,
} from './format-tick-time';
export {
  deriveAngleLifetimeStats,
  groupEntriesByAngle,
  type AngleLifetimeStats,
  type AngleEntriesSection,
} from './angle-lifetime';
export {
  deriveClimbLedger,
  deriveDirectionStatuses,
  type ClimbDirection,
  type ClimbLedger,
  type ClimbVerdict,
  type DirectionResult,
  type DirectionStatuses,
  type LedgerDirections,
  type DeriveClimbLedgerOptions,
  type LedgerAngleSection,
  type LedgerDay,
  type LedgerStatus,
  type LedgerTotals,
} from './climb-ledger';
export {
  compareNewestFirst,
  deriveClimbTimeline,
  foldTimeline,
  type ClimbTimeline,
  type TimelineDay,
  type LogRecency,
  type TimelineRow,
  type TimelineSpan,
} from './climb-timeline';
export {
  buildTimelineChart,
  type TimelineChart,
  type TimelineChartColumn,
  type TimelineChartGroup,
} from './climb-timeline-chart';
export { deriveProfileViewModel, type DeriveProfileViewModelInput, type ProfileViewModel } from './derive-view-model';
export {
  buildWeekSummary,
  type BuildWeekSummaryOptions,
  type WeekActivityEntry,
  type WeekDay,
  type WeekRecord,
  type WeekRecordKind,
  type WeekSummary,
} from './week-summary';
export { deriveProjects, type ClimbProject, type ProjectTickEntry } from './projects';
export * from './summary';
export { buildProgressCharts } from './progress-charts';
