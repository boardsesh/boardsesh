import { memo, useCallback, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  benchmarkSetupLabel,
  isSameBenchmarkSetup,
  type BenchmarkModel,
} from '../../../lib/profile-benchmarks/benchmark-model';
import type { BenchmarkSetupRequest } from '../../../lib/profile-benchmarks/use-profile-benchmarks';
import { spacing } from '../../../theme/tokens';
import { AppMenu } from '../../AppMenu';
import { EmptyState } from '../../EmptyState';
import { Text } from '../../Text';
import { BenchmarkGradeList } from '../benchmarks/BenchmarkGradeList';
import { useBenchmarkText } from '../benchmarks/use-benchmark-text';
import { ProfileCard } from '../ProfileCard';
import { ProfileSummaryView, type ProfileSummarySection } from '../ProfileSummaryView';
import { useProfileFormat } from '../use-profile-format';

export type BenchmarksDetailViewProps = {
  /** Null: the setup has no list, or the climber has no benchmark send the viewer may see. */
  model: BenchmarkModel | null;
  /** The answer is the setup before, standing in while the one picked loads. */
  stale?: boolean;
  onSelectSetup: (setup: BenchmarkSetupRequest) => void;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

/** "Kilter Original · 40°", as a menu of every setup with a send when there is more than one. */
const SetupPicker = memo(function SetupPicker({
  model,
  onSelect,
}: {
  model: BenchmarkModel;
  onSelect: (setup: BenchmarkSetupRequest) => void;
}) {
  const { t } = useProfileFormat();
  const current = benchmarkSetupLabel(model.setup);
  // A native menu can deliver a tap queued before this render: read the latest setups then.
  const setupsRef = useRef(model.setups);
  setupsRef.current = model.setups;
  const handleSelect = useCallback(
    (index: number) => {
      const setup = setupsRef.current[index];
      if (setup) {
        onSelect(setup);
      }
    },
    [onSelect],
  );
  const actions = useMemo(
    () =>
      model.setups.map((setup) => ({
        label: benchmarkSetupLabel(setup),
        selected: isSameBenchmarkSetup(setup, model.setup),
      })),
    [model.setups, model.setup],
  );
  if (model.setups.length < 2) {
    return (
      <Text variant="footnote" tone="secondary" style={styles.caption}>
        {current}
      </Text>
    );
  }
  return (
    <View style={styles.picker} testID="profile-benchmarks-setup-picker">
      <AppMenu
        label={current}
        accessibilityLabel={t('mobile.profileSummary.benchmarks.setupA11y', { setup: current })}
        actions={actions}
        onSelectIndex={handleSelect}
      />
    </View>
  );
});

/**
 * Every grade of one setup's benchmark list, done out of total with a check on each complete grade,
 * under the setup picker. Counts are every send ever, whatever range the Profile shows. Props only:
 * the connected screen and the stories both render it.
 */
export const BenchmarksDetailView = memo(function BenchmarksDetailView({
  model,
  stale = false,
  onSelectSetup,
  bottomInset,
  refreshing,
  onRefresh,
}: BenchmarksDetailViewProps) {
  const { t } = useProfileFormat();
  const text = useBenchmarkText(model);
  const sections = useMemo<ProfileSummarySection[]>(
    () =>
      model && text
        ? [
            {
              key: 'grades',
              rhythm: 'bare',
              stale,
              node: (
                <ProfileCard
                  headline={text.headline}
                  subline={text.subline}
                  summaryAccessibilityLabel={`${text.headline}. ${text.subline}`}
                >
                  <BenchmarkGradeList rows={model.rows} />
                </ProfileCard>
              ),
            },
          ]
        : [],
    [model, text, stale],
  );
  const hero = useMemo(
    () => (model ? <SetupPicker model={model} onSelect={onSelectSetup} /> : null),
    [model, onSelectSetup],
  );
  if (!model) {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }} testID="profile-benchmarks-empty">
        <View style={styles.empty}>
          <EmptyState
            size="section"
            title={t('mobile.profileSummary.benchmarks.emptyTitle')}
            body={t('mobile.profileSummary.benchmarks.emptyBody')}
          />
        </View>
      </ScrollView>
    );
  }
  return (
    <ProfileSummaryView
      topInset={0}
      bottomInset={bottomInset}
      nativeRootHeader={false}
      hero={hero}
      sections={sections}
      refreshing={refreshing}
      onRefresh={onRefresh}
    />
  );
});

const styles = StyleSheet.create({
  caption: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[3] },
  picker: { flexDirection: 'row', paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[3] },
  empty: { paddingTop: spacing[2] },
});
