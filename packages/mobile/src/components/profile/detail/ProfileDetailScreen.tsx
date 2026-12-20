import { createLocalCalendar } from '@boardsesh/profile-stats';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useBottomChromeMetrics } from '../../../hooks/use-bottom-chrome-metrics';
import { useOfflineQueryState } from '../../../hooks/use-offline-query-state';
import { nowMs } from '../../../lib/clock';
import { usePublicProfile } from '../../../lib/graphql/hooks/use-social';
import type { ProfileScopeMode, ProfileScopeRequest } from '../../../lib/profile-scope-store';
import type { ProfileSummaryDetailKind } from '../../../lib/profile-summary/detail-route';
import { logbookScopeOnScreen, profileLogbookHref } from '../../../lib/profile-summary/logbook-href';
import { useProfileSummary } from '../../../lib/profile-summary/use-profile-summary';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { spacing } from '../../../theme/tokens';
import { OfflineStateView } from '../../OfflineStateView';
import { useOpenTopSend } from '../use-open-top-send';
import { ProfileDetailSkeleton } from './ProfileDetailSkeleton';
import { ProfileDetailView } from './ProfileDetailView';

export type ProfileDetailScreenProps = {
  kind: ProfileSummaryDetailKind;
  /** Whose profile. */
  userId: string | undefined;
  /** `self`: the signed-in climber's own profile. */
  mode: ProfileScopeMode;
  /** The scope the Profile had, from the route. The screen never changes it. */
  scope: ProfileScopeRequest;
};

/**
 * A Profile card's detail screen: the same `profileSummary` query and scope as the Profile, so opening
 * one from the Profile reads the cache and sends no request. Loading is a skeleton, a scope that cannot
 * load is the offline placard right under the header with Retry, and an empty scope is a short placard.
 */
export const ProfileDetailScreen = memo(function ProfileDetailScreen({
  kind,
  userId,
  mode,
  scope,
}: ProfileDetailScreenProps) {
  const { t } = useTranslation('you');
  const router = useScopedRouter();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const isSelf = mode === 'self';
  const { summary, topSends, isCurrent, timeZone, query } = useProfileSummary({ userId, scope, mode });
  const today = useMemo(() => createLocalCalendar(timeZone).dateOf(nowMs()), [timeZone]);
  const openTopSend = useOpenTopSend(mode);
  // Someone else's name, for the third-person headlines. Their profile is already in the cache.
  const publicProfile = usePublicProfile(isSelf ? undefined : userId);
  const name = publicProfile.data?.displayName || t('mobile.unknownName');

  // A month row opens that month's logbook on the board on screen; the Logbook screen counts the visit.
  const boardType = summary?.scope.boardType ?? null;
  const openMonth = useCallback(
    (month: string) => {
      if (!userId) {
        return;
      }
      const shown = { period: 'month' as const, month, year: null, boardType };
      const monthScope = logbookScopeOnScreen(shown, scope, today.slice(0, 7));
      router.push(profileLogbookHref({ userId, scope: monthScope, source: 'profile_card' }));
    },
    [userId, boardType, scope, today, router],
  );

  const { refetch, isRefetching } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);
  const offline = useOfflineQueryState({
    status: query.status,
    fetchStatus: query.fetchStatus,
    data: isCurrent ? query.data : undefined,
    error: query.error,
  });

  if (summary && isCurrent) {
    return (
      <ProfileDetailView
        kind={kind}
        summary={summary}
        topSends={topSends}
        perspective={mode}
        name={name}
        today={today}
        onOpenTopSend={openTopSend}
        onOpenMonth={userId ? openMonth : undefined}
        bottomInset={scrollBottomPadding}
        refreshing={isRefetching}
        onRefresh={refresh}
      />
    );
  }
  if (offline.isBlocked && offline.reason) {
    // Directly under the header, as the Profile does: a centred full-height box would drop it half a screen down.
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: scrollBottomPadding }} testID="profile-detail-blocked">
        <View style={styles.placard}>
          <OfflineStateView
            effectiveOffline={offline.isOffline}
            reason={offline.reason}
            errorTitle={t('mobile.profile.errorTitle')}
            onRetry={refresh}
          />
        </View>
      </ScrollView>
    );
  }
  return <ProfileDetailSkeleton />;
});

const styles = StyleSheet.create({
  placard: { paddingTop: spacing[2] },
});
