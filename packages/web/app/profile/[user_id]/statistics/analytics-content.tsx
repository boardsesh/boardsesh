'use client';

import React, { useState, useCallback } from 'react';
import Box from '@mui/material/Box';
import LinearProgress from '@mui/material/LinearProgress';
import Button from '@mui/material/Button';
import { EmptyState } from '@/app/components/ui/empty-state';
import { useTranslation } from 'react-i18next';
import type {
  GetUserClimbPercentileQueryResponse,
  GetUserProfileStatsQueryResponse,
} from '@boardsesh/graphql/operations/ticks';
import StatsSummary from '../components/stats-summary';
import BoardStatsSection from '../components/board-stats-section';
import { useProfileData } from '../hooks/use-profile-data';
import { StatsFilterBridgeInjector } from '@/app/components/stats-filter-bridge/stats-filter-bridge-context';
import StatsFilterDrawer from '@/app/components/stats-filter-drawer/stats-filter-drawer';
import styles from '../profile-page.module.css';

type AnalyticsContentProps = {
  userId: string;
  initialProfileStats?: GetUserProfileStatsQueryResponse['userProfileStats'] | null;
  initialPercentile?: GetUserClimbPercentileQueryResponse['userClimbPercentile'] | null;
  initialIsOwnProfile?: boolean;
};

export default function AnalyticsContent({
  userId,
  initialProfileStats,
  initialPercentile,
  initialIsOwnProfile,
}: AnalyticsContentProps) {
  const { t } = useTranslation('profile');
  const {
    isOwnProfile,
    selectedBoard,
    setSelectedBoard,
    activityCount,
    allowCustomDates,
    refreshingCharts,
    chartFailure,
    unifiedTimeframe,
    setUnifiedTimeframe,
    fromDate,
    setFromDate,
    toDate,
    setToDate,
    weeklyBars,
    aggregatedFlashRedpointBars,
    vPointsTimeline,
    loadingAggregated,
    aggregatedStackedBars,
    loadingProfileStats,
    statisticsSummary,
    hardestSend,
    hardestFlash,
    percentile,
  } = useProfileData(userId, {
    initialProfileStats: initialProfileStats ?? undefined,
    initialPercentile,
    initialIsOwnProfile,
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerRendered, setDrawerRendered] = useState(false);

  const openDrawer = useCallback(() => {
    setDrawerRendered(true);
    setDrawerOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  const handleDrawerTransitionEnd = useCallback((open: boolean) => {
    if (!open) {
      setDrawerRendered(false);
    }
  }, []);

  const hasActiveFilters = unifiedTimeframe !== 'all' || selectedBoard !== 'all';

  return (
    <Box className={styles.layout}>
      <StatsFilterBridgeInjector
        openDrawer={openDrawer}
        pageTitle={t('filter.pageTitle')}
        backUrl={`/profile/${userId}`}
        hasActiveFilters={hasActiveFilters}
        isActive
      />
      <Box component="main" className={styles.content} aria-busy={refreshingCharts}>
        {refreshingCharts && <LinearProgress sx={{ position: 'absolute', insetInline: 0 }} />}
        {chartFailure ? (
          <EmptyState
            description={
              chartFailure.offline ? t('stats.boardOverview.totalsOffline') : t('stats.boardOverview.totalsError')
            }
          >
            <Button onClick={chartFailure.retry}>{t('common:actions.retry')}</Button>
          </EmptyState>
        ) : (
          <StatsSummary
            statisticsSummary={statisticsSummary}
            hardestSend={hardestSend}
            hardestFlash={hardestFlash}
            loadingProfileStats={loadingProfileStats}
            loadingAggregated={loadingAggregated}
            weeklyBars={weeklyBars}
            aggregatedStackedBars={aggregatedStackedBars}
            aggregatedFlashRedpointBars={aggregatedFlashRedpointBars}
            vPointsTimeline={vPointsTimeline}
            percentile={percentile}
          />
        )}
        <BoardStatsSection
          selectedBoard={selectedBoard}
          loading={loadingAggregated}
          activityCount={activityCount}
          isOwnProfile={isOwnProfile}
        />
      </Box>
      {drawerRendered && (
        <StatsFilterDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          selectedBoard={selectedBoard}
          onBoardChange={setSelectedBoard}
          allowCustomDates={allowCustomDates}
          timeframe={unifiedTimeframe}
          onTimeframeChange={setUnifiedTimeframe}
          fromDate={fromDate}
          onFromDateChange={setFromDate}
          toDate={toDate}
          onToDateChange={setToDate}
          onTransitionEnd={handleDrawerTransitionEnd}
        />
      )}
    </Box>
  );
}
