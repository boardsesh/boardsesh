import dayjs from 'dayjs';
import type { GradeDisplayFormat } from '@boardsesh/play-view';
import { buildWeeklyBars } from './chart-builders';
import { deriveProfileViewModel } from './derive-view-model';
import { tickTimeMs } from './format-tick-time';
import { BOARD_TYPES, buildLayoutNameLookup } from './layouts';
import { createLocalCalendar, tickLocalDate, type ProfileTickFact } from './summary';
import type { LogbookEntry, PeriodComparisonMode, UnifiedTimeframeType } from './types';

type ChartTick = Pick<
  ProfileTickFact,
  | 'climbedAt'
  | 'dayPrecision'
  | 'reportingDate'
  | 'boardType'
  | 'layoutId'
  | 'climbUuid'
  | 'status'
  | 'angle'
  | 'attemptCount'
  | 'difficulty'
>;

type ChartFact = {
  fact: ChartTick;
  boardDisplayName?: string | null;
  loggedDifficulty?: number | null;
};

type ProgressScope = {
  boardType?: string | null;
  layoutId?: number | null;
  timeZone?: string | null;
  charts: {
    timeframe: UnifiedTimeframeType;
    gradeFormat: GradeDisplayFormat;
    comparisonMode: PeriodComparisonMode;
    fromDate?: string | null;
    toDate?: string | null;
    angle?: number | null;
  };
};

/**
 * The chart builders work in the process's local clock. Supply calendar times
 * in the reader's zone without changing that clock or a process-wide default.
 * Date-only imports retain the reported date regardless of the viewer's zone.
 */
function chartClock(timeZone: string | null | undefined) {
  const calendar = createLocalCalendar(timeZone);
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: calendar.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return (ms: number, fact?: ChartTick) => {
    const day = fact ? tickLocalDate(fact, ms, calendar) : calendar.dateOf(ms);
    const time = fact?.dayPrecision ? '12:00:00' : clock.format(ms);
    return dayjs(`${day}T${time}`).millisecond(fact?.dayPrecision ? 0 : new Date(ms).getUTCMilliseconds());
  };
}

/**
 * Reuse Progress's grade, V-point, distinct-climb and comparison rules.
 * Project explicit aggregates only. The intermediate rows stay here even if
 * deriveProfileViewModel acquires additional fields in future.
 */
export function buildProgressCharts(rows: readonly ChartFact[], scope: ProgressScope, epochMs = Date.now()) {
  const { charts } = scope;
  const clock = chartClock(scope.timeZone);
  const now = clock(epochMs);
  const allBoardsTicks: Record<string, LogbookEntry[]> = Object.fromEntries(BOARD_TYPES.map((board) => [board, []]));
  const spray: LogbookEntry[] = [];
  for (const { fact, boardDisplayName, loggedDifficulty } of rows) {
    const ms = tickTimeMs(fact.climbedAt);
    if (!Number.isFinite(ms) || !Object.hasOwn(allBoardsTicks, fact.boardType)) {
      continue;
    }
    const entry: LogbookEntry = {
      // Keep the calendar date in the prefix read by the custom filter.
      climbed_at: clock(ms, fact).format('YYYY-MM-DDTHH:mm:ss.SSSZ'),
      difficulty: loggedDifficulty === undefined ? fact.difficulty : loggedDifficulty,
      effectiveDifficulty: fact.difficulty,
      boardDisplayName,
      boardType: fact.boardType,
      layoutId: fact.layoutId,
      climbUuid: fact.climbUuid,
      status: fact.status,
      angle: fact.angle,
      tries: fact.attemptCount,
    };
    if (fact.boardType === 'spray') {
      spray.push(entry);
    }
    if (scope.boardType && scope.layoutId != null && scope.layoutId !== fact.layoutId) {
      continue;
    }
    if (charts.angle != null && charts.angle !== fact.angle) {
      continue;
    }
    allBoardsTicks[fact.boardType].push(entry);
  }

  const model = deriveProfileViewModel({
    allBoardsTicks,
    selectedBoard: scope.boardType ?? 'all',
    timeframe: charts.timeframe,
    gradeFormat: charts.gradeFormat,
    comparisonMode: charts.comparisonMode,
    fromDate: charts.fromDate ?? '',
    toDate: charts.toDate ?? '',
    now,
    // The lifetime layout totals come from the existing userProfileStats aggregate.
    profileStats: null,
  });
  return {
    activityCount: model.filteredLogbook.length,
    layoutNames: Array.from(buildLayoutNameLookup({ spray }), ([key, label]) => ({ key, label })),
    overviewBars: buildWeeklyBars(
      model.filteredLogbook,
      now.subtract(3, 'month').format('YYYY-MM-DD'),
      now.format('YYYY-MM-DD'),
      charts.gradeFormat,
    ),
    weeklyBars: model.weeklyBars,
    aggregatedStackedBars: model.aggregatedStackedBars,
    aggregatedFlashRedpointBars: model.aggregatedFlashRedpointBars,
    vPointsTimeline: model.vPointsTimeline,
    activityHeatmap: model.activityHeatmap,
    hardestSend: model.hardestSend,
    hardestFlash: model.hardestFlash,
    periodComparison: model.periodComparison,
  };
}
