import { deriveProfileViewModel, type LogbookEntry } from '@boardsesh/profile-stats';
import dayjs from 'dayjs';
import type { ProgressViewData } from '../../components/you/ProgressView';

const NOW = dayjs('2026-10-26T12:00:00.000Z');
const noop = () => {};
const entries: LogbookEntry[] = Array.from({ length: 48 }, (_, index) => ({
  climbed_at: NOW.subtract(Math.floor(index / 4) * 3, 'day').toISOString(),
  difficulty: 13 + (index % 10),
  tries: 1 + (index % 3),
  angle: 40,
  status: index % 3 === 0 ? 'flash' : 'send',
  climbUuid: `profile-climb-${index}`,
  layoutId: 1,
  boardType: 'kilter',
}));

// Six sends for the short-logbook stories: V3 and V4 twice, V5 and V6 once.
const FEW_SEND_GRADES = [16, 16, 18, 18, 20, 22];
const fewEntries: LogbookEntry[] = FEW_SEND_GRADES.map((difficulty, index) => ({
  climbed_at: NOW.subtract(index * 9, 'day').toISOString(),
  difficulty,
  tries: 1 + (index % 2),
  angle: 40,
  status: index === 0 ? 'flash' : 'send',
  climbUuid: `profile-few-climb-${index}`,
  layoutId: 1,
  boardType: 'kilter',
}));

/** Progress with six sends: the grade chart draws as a dot strip. */
export function profileFewSendsStoryData(): ProgressViewData {
  return profileStoryData(false, fewEntries, [
    { grade: '16', count: 2 },
    { grade: '18', count: 2 },
    { grade: '20', count: 1 },
    { grade: '22', count: 1 },
  ]);
}

const DEFAULT_GRADE_COUNTS = [
  { grade: '13', count: 18 },
  { grade: '16', count: 16 },
  { grade: '22', count: 14 },
];

export function profileStoryData(
  empty = false,
  ticks: LogbookEntry[] = entries,
  gradeCounts = DEFAULT_GRADE_COUNTS,
): ProgressViewData {
  const climbCount = empty ? 0 : new Set(ticks.map((tick) => tick.climbUuid)).size;
  return {
    ...deriveProfileViewModel({
      allBoardsTicks: empty ? {} : { kilter: ticks },
      selectedBoard: 'all',
      timeframe: 'all',
      fromDate: '',
      toDate: '',
      gradeFormat: 'v-grade',
      comparisonMode: 'trailing',
      now: NOW,
      profileStats: {
        totalDistinctClimbs: climbCount,
        layoutStats: empty
          ? []
          : [
              {
                layoutKey: 'kilter-1',
                boardType: 'kilter',
                layoutId: 1,
                distinctClimbCount: climbCount,
                gradeCounts,
              },
            ],
      },
    }),
    activityCount: empty ? 0 : ticks.length,
    loading: false,
    refreshing: false,
    refetch: noop,
    retryTotals: noop,
    totalsStatus: 'ready',
    selectedBoard: 'all',
    timeframe: 'all',
    comparisonMode: 'trailing',
    setComparisonMode: noop,
    hasActiveFilters: false,
    percentile: null,
    offline: { isOffline: false, isBlocked: false, reason: null },
  };
}
