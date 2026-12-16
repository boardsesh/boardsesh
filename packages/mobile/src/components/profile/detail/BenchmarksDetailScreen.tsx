import { useNavigation } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useBottomChromeMetrics } from '../../../hooks/use-bottom-chrome-metrics';
import { useOfflineQueryState } from '../../../hooks/use-offline-query-state';
import { benchmarkSetupsOf } from '../../../lib/profile-benchmarks/benchmark-model';
import { useOpenBenchmarkGrade } from '../../../lib/profile-benchmarks/use-open-benchmark-grade';
import {
  useProfileBenchmarks,
  type BenchmarkSetupRequest,
} from '../../../lib/profile-benchmarks/use-profile-benchmarks';
import type { ProfileScopeRequest } from '../../../lib/profile-scope-store';
import { spacing } from '../../../theme/tokens';
import { OfflineStateView } from '../../OfflineStateView';
import { benchmarkTermOfBoard, useBenchmarkModel, useBenchmarkTitle } from '../benchmarks/use-benchmark-text';
import { BenchmarkSetupPicker, BenchmarksDetailView } from './BenchmarksDetailView';
import { ProfileDetailSkeleton } from './ProfileDetailSkeleton';

export type BenchmarksDetailScreenProps = {
  /** Whose profile. */
  userId: string;
  /** The Profile's scope, from the route: its board and layout decide which setups are listed. */
  scope: ProfileScopeRequest;
  /** The setup the card showed, from the route. Null asks for the default. */
  initialSetup: BenchmarkSetupRequest | null;
  /** The climber's own Profile: a grade opens its unsent benchmarks on the Climbs tab. */
  isSelf?: boolean;
};

/**
 * The Benchmarks detail screen: every grade of one setup, and a picker over the setups in scope.
 * Opening it from the card starts from the card's answer. The header title follows the board's
 * word, so picking a Tension setup after a Kilter one turns "Verified" into "Benchmarks".
 */
export const BenchmarksDetailScreen = memo(function BenchmarksDetailScreen({
  userId,
  scope,
  initialSetup,
  isSelf = false,
}: BenchmarksDetailScreenProps) {
  const { t } = useTranslation('you');
  const navigation = useNavigation();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const [setup, setSetup] = useState(initialSetup);
  const benchmarkScope = useMemo(
    () => ({ boardType: scope.boardType, layoutId: scope.layoutId }),
    [scope.boardType, scope.layoutId],
  );
  const { data, isCurrent, query } = useProfileBenchmarks({ userId, scope: benchmarkScope, setup });
  const model = useBenchmarkModel(data);
  const openGrade = useOpenBenchmarkGrade(model);
  // The last answer's setups outlive a failed fetch of a setup just picked, so the picker can leave it.
  const answered = useMemo(() => benchmarkSetupsOf(data), [data]);
  const [setups, setSetups] = useState(answered);
  if (data && setups !== answered) {
    setSetups(answered);
  }

  const term = model?.term ?? benchmarkTermOfBoard(setup?.boardType ?? initialSetup?.boardType ?? scope.boardType);
  const title = useBenchmarkTitle(term);
  useEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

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

  if (data) {
    return (
      <BenchmarksDetailView
        model={model}
        stale={!isCurrent}
        selectedSetup={setup}
        setups={setups}
        term={term}
        onSelectSetup={setSetup}
        onSelectGrade={isSelf && isCurrent ? openGrade : undefined}
        bottomInset={scrollBottomPadding}
        refreshing={isRefetching}
        onRefresh={refresh}
      />
    );
  }
  if (offline.isBlocked && offline.reason) {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: scrollBottomPadding }} testID="profile-benchmarks-blocked">
        {setup && setups.length > 1 ? (
          <BenchmarkSetupPicker setups={setups} selected={setup} onSelect={setSetup} />
        ) : null}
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
