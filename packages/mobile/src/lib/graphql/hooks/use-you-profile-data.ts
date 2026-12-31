import { useCallback, useMemo, useState } from 'react';
import { useIsFocused } from 'expo-router';
import {
  buildStatisticsSummary,
  type UnifiedTimeframeType,
  type PeriodComparisonMode,
  type RawGradeHighlight,
} from '@boardsesh/profile-stats';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { useOfflineQueryState } from '../../../hooks/use-offline-query-state';
import { getDeviceTimezone } from '../../device-timezone';
import { useProfileCharts, useUserProfileStats, useUserClimbPercentile } from './use-you-data';

/**
 * Where the authoritative all-board totals (`userProfileStats`) stand. The header
 * renders a number only for `'ready'`: a failed or not-yet-landed request would
 * otherwise read as a real "0 climbs sent" next to records the logbook did load.
 */
export type ProfileTotalsStatus = 'loading' | 'ready' | 'error' | 'offline';

export function profileTotalsStatus(query: {
  data?: unknown;
  status: 'pending' | 'error' | 'success';
  fetchStatus: 'fetching' | 'paused' | 'idle';
}): ProfileTotalsStatus {
  if (query.data !== undefined && query.data !== null) {
    return 'ready';
  }
  // offlineFirst pauses a request it can't send; it stays `pending` for good.
  if (query.fetchStatus === 'paused') {
    return 'offline';
  }
  if (query.status === 'error') {
    return 'error';
  }
  return 'loading';
}

function gradeHighlight(
  grade: Omit<RawGradeHighlight, 'status'> | null | undefined,
  status: RawGradeHighlight['status'],
): RawGradeHighlight | null {
  return grade ? { label: grade.label, difficulty: grade.difficulty, status } : null;
}

/** Progress filter controls and presentation of server-side chart aggregates. */
export function useYouProfileData(userId: string | undefined) {
  const { gradeFormat } = useGradeFormat();

  const [selectedBoard, setSelectedBoard] = useState<string>('all');
  const [timeframe, setTimeframe] = useState<UnifiedTimeframeType>('all');
  const [comparisonMode, setComparisonMode] = useState<PeriodComparisonMode>('trailing');
  const onScreen = useIsFocused();
  const chartsQuery = useProfileCharts(
    userId,
    {
      period: 'allTime',
      boardType: selectedBoard === 'all' ? null : selectedBoard,
      timeZone: getDeviceTimezone() ?? 'UTC',
      charts: { timeframe, gradeFormat, comparisonMode },
    },
    { onScreen },
  );
  const profileStatsQuery = useUserProfileStats(userId, { onScreen });
  const percentileQuery = useUserClimbPercentile(userId, { onScreen });
  const charts = chartsQuery.data;
  const statisticsSummary = useMemo(
    () =>
      buildStatisticsSummary(
        profileStatsQuery.data ?? null,
        gradeFormat,
        new Map(charts?.layoutNames.map(({ key, label }) => [key, label])),
      ),
    [charts, gradeFormat, profileStatsQuery.data],
  );

  const totalsStatus = profileTotalsStatus(profileStatsQuery);
  const retryTotals = useCallback(() => {
    void profileStatsQuery.refetch();
  }, [profileStatsQuery]);

  const refetch = useCallback(() => {
    void chartsQuery.refetch();
    void profileStatsQuery.refetch();
    void percentileQuery.refetch();
  }, [chartsQuery, profileStatsQuery, percentileQuery]);

  // With `networkMode: 'offlineFirst'`, an offline fetch pauses instead of
  // failing, so `isPending` stays true forever and `loading` below would spin
  // for good. This is what the Progress tab renders instead.
  const offline = useOfflineQueryState([chartsQuery, profileStatsQuery]);

  // `!userId` (the brief post-login window before useProfile resolves) counts
  // as loading so the Progress tab shows a spinner instead of flashing the
  // empty state, then the charts. Only the chart request gates the spinner: the
  // all-board totals have their own loading and error states in the header, so
  // a slow or paused totals request can't hold the whole tab on a spinner.
  const loading = !offline.isBlocked && (!userId || chartsQuery.isPending);

  const refreshing = chartsQuery.isRefetching || profileStatsQuery.isRefetching || percentileQuery.isRefetching;

  const hasActiveFilters = timeframe !== 'all' || selectedBoard !== 'all';

  return {
    loading,
    offline,
    refreshing,
    refetch,
    percentile: percentileQuery.data ?? null,
    totalsStatus,
    retryTotals,

    // Filter state
    selectedBoard,
    setSelectedBoard,
    timeframe,
    setTimeframe,
    comparisonMode,
    setComparisonMode,
    hasActiveFilters,

    statisticsSummary,
    activityCount: charts?.activityCount ?? null,
    weeklyBars: charts?.weeklyBars ?? null,
    aggregatedStackedBars: charts?.aggregatedStackedBars ?? null,
    aggregatedFlashRedpointBars: charts?.aggregatedFlashRedpointBars ?? null,
    vPointsTimeline: charts?.vPointsTimeline ?? null,
    activityHeatmap: charts?.activityHeatmap ?? null,
    hardestSend: gradeHighlight(charts?.hardestSend, 'send'),
    hardestFlash: gradeHighlight(charts?.hardestFlash, 'flash'),
    periodComparison: charts?.periodComparison
      ? { ...charts.periodComparison, sendsPercentChange: charts.periodComparison.sendsPercentChange ?? null }
      : null,
  };
}
