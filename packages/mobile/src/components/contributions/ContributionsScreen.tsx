// The container behind /contributions (#8409): the signed-in climber, the two
// network-only reads, the offline placard and opening a climb. Everything it
// shows is built by contributions-view-model.ts and drawn by
// ContributionsScreenView.

import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { hapticLight } from '../../lib/haptics';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useAuth } from '../../providers/auth-provider';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { spacing } from '../../theme/tokens';
import type { ContributionRowModel } from './contribution-row-model';
import { buildContributionsBody } from './contributions-view-model';
import { ContributionsScreenView } from './ContributionsScreenView';
import { useContributionHistory, useContributionStanding } from './use-contribution-points';

export default function ContributionsScreen() {
  const { t, i18n } = useTranslation('contributions');
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const accountId = isAuthenticated ? userId : undefined;
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const [explainerVisible, setExplainerVisible] = useState(false);

  const standingQuery = useContributionStanding(accountId);
  const { query: historyQuery, groups, loadMore } = useContributionHistory(accountId);
  const standingOffline = useOfflineQueryState(standingQuery);
  const historyOffline = useOfflineQueryState(historyQuery);

  const locale = i18n.language;
  const standing = standingQuery.data;
  const signedOut = !authLoading && !isAuthenticated;
  // Only a read that failed or paused with nothing loaded blocks: a failed
  // refetch or next page keeps what is already on screen.
  const blocked = standingOffline.isBlocked || historyOffline.isBlocked;
  const blockedReason = blocked ? (standingOffline.reason ?? historyOffline.reason) : null;
  const loading = !accountId || standingQuery.isPending || historyQuery.isPending;
  const historyComplete = !historyQuery.hasNextPage;
  const body = useMemo(
    () =>
      buildContributionsBody({
        signedOut,
        blockedReason,
        loading,
        standing,
        groups,
        historyComplete,
        t,
        locale,
        now: new Date(),
      }),
    [signedOut, blockedReason, loading, standing, groups, historyComplete, t, locale],
  );

  const { refetch: refetchStanding } = standingQuery;
  const { refetch: refetchHistory, isRefetching, isFetchingNextPage } = historyQuery;
  const handleRefresh = useCallback(() => {
    void refetchStanding({ cancelRefetch: false });
    void refetchHistory({ cancelRefetch: false });
  }, [refetchStanding, refetchHistory]);
  const signIn = useCallback(() => router.push('/auth/login'), [router]);
  const openExplainer = useCallback(() => setExplainerVisible(true), []);
  const closeExplainer = useCallback(() => setExplainerVisible(false), []);
  const openClimb = useCallback(
    (row: ContributionRowModel) => {
      const target = row.open;
      if (!target) {
        return;
      }
      hapticLight();
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid: target.climbUuid,
          boardType: target.boardType,
          layoutId: target.boardConfig.layoutId,
          angle: target.angle,
          sizeId: target.boardConfig.sizeId,
          setIds: target.boardConfig.setIds.join(','),
        },
        { openPlayDrawer, router },
      );
    },
    [openPlayDrawer, router],
  );

  return (
    <ContributionsScreenView
      body={body}
      explainerVisible={explainerVisible}
      onOpenExplainer={openExplainer}
      onCloseExplainer={closeExplainer}
      onRetry={handleRefresh}
      onSignIn={signIn}
      onRefresh={handleRefresh}
      refreshing={isRefetching && !isFetchingNextPage}
      onEndReached={loadMore}
      fetchingNextPage={isFetchingNextPage}
      onOpenClimb={openClimb}
      paddingBottom={scrollBottomPadding + spacing[4]}
    />
  );
}
