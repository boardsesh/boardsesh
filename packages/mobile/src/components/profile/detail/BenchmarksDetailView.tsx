import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import {
  benchmarkSetupLabel,
  isSameBenchmarkSetup,
  type BenchmarkGradeItem,
  type BenchmarkModel,
  type BenchmarkTerm,
} from '../../../lib/profile-benchmarks/benchmark-model';
import type { BenchmarkSetupRequest } from '../../../lib/profile-benchmarks/use-profile-benchmarks';
import { spacing } from '../../../theme/tokens';
import { AppMenu } from '../../AppMenu';
import { EmptyState } from '../../EmptyState';
import { Text } from '../../Text';
import { BenchmarkGradeList } from '../benchmarks/BenchmarkGradeList';
import { useBenchmarkText } from '../benchmarks/use-benchmark-text';
import { heroStatsStack } from '../hero-layout';
import { ProfileCard } from '../ProfileCard';
import { ProfileSummaryView, type ProfileSummarySection } from '../ProfileSummaryView';
import { useProfileFormat } from '../use-profile-format';

export type BenchmarksDetailViewProps = {
  /** Null: the setup has no list, or the climber has no benchmark send the viewer may see. */
  model: BenchmarkModel | null;
  /** The answer is the setup before, standing in while the one picked loads. */
  stale?: boolean;
  /** The setup asked for. It names the picker while its answer loads; the answer's own setup otherwise. */
  selectedSetup?: BenchmarkSetupRequest | null;
  /** Every setup in scope with a send: the picker's rows, kept when the picked setup has nothing to show. */
  setups: readonly BenchmarkSetupRequest[];
  /** The board's word for its list, for the empty state, which has no answer to read it from. */
  term?: BenchmarkTerm;
  onSelectSetup: (setup: BenchmarkSetupRequest) => void;
  /** Opens a grade's unsent benchmarks: the climber's own Profile only. */
  onSelectGrade?: (row: BenchmarkGradeItem) => void;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

/** "Kilter Original · 40°", as a menu of every setup with a send when there is more than one. */
export const BenchmarkSetupPicker = memo(function BenchmarkSetupPicker({
  setups,
  selected,
  onSelect,
}: {
  setups: readonly BenchmarkSetupRequest[];
  selected: BenchmarkSetupRequest;
  onSelect: (setup: BenchmarkSetupRequest) => void;
}) {
  const { t } = useProfileFormat();
  const current = benchmarkSetupLabel(selected);
  // A native menu can deliver a tap queued before this render: read the latest setups then.
  const setupsRef = useRef(setups);
  setupsRef.current = setups;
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
      setups.map((setup) => ({
        label: benchmarkSetupLabel(setup),
        selected: isSameBenchmarkSetup(setup, selected),
      })),
    [setups, selected],
  );
  // The capsule ends inside the row and cuts a long label at large text sizes rather than running
  // off the screen; the open menu and VoiceOver still name the whole setup.
  const [rowWidth, setRowWidth] = useState<number>();
  const handleLayout = useCallback((event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width), []);
  if (setups.length < 2) {
    return (
      <Text variant="footnote" tone="secondary" style={styles.caption}>
        {current}
      </Text>
    );
  }
  return (
    <View style={styles.picker} onLayout={handleLayout} testID="profile-benchmarks-setup-picker">
      <AppMenu
        label={current}
        maxWidth={rowWidth === undefined ? undefined : rowWidth - PICKER_INSET * 2}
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
  selectedSetup,
  setups,
  term = 'benchmark',
  onSelectSetup,
  onSelectGrade,
  bottomInset,
  refreshing,
  onRefresh,
}: BenchmarksDetailViewProps) {
  const { t } = useProfileFormat();
  const text = useBenchmarkText(model);
  // The picker above names the setup, so the card says only the counts. At the text sizes where the
  // grades stack, the picker's capsule cuts the setup's name, so the card names it again.
  const { fontScale } = useWindowDimensions();
  const pickerCutsSetup = setups.length > 1 && heroStatsStack(fontScale);
  const subline = pickerCutsSetup ? text?.subline : text?.overall;
  const shown = selectedSetup ?? model?.setup ?? null;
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
                  subline={subline}
                  summaryAccessibilityLabel={subline ? `${text.headline}. ${subline}` : text.headline}
                >
                  <BenchmarkGradeList rows={model.rows} onSelectRow={onSelectGrade} />
                </ProfileCard>
              ),
            },
          ]
        : [],
    [model, text, subline, stale, onSelectGrade],
  );
  const hero = useMemo(
    () => (shown ? <BenchmarkSetupPicker setups={setups} selected={shown} onSelect={onSelectSetup} /> : null),
    [shown, setups, onSelectSetup],
  );
  if (!model) {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }} testID="profile-benchmarks-empty">
        {/* The way back to a setup with sends: a setup with none must not be a dead end. */}
        {hero}
        <View style={styles.empty}>
          <EmptyState
            size="section"
            title={
              term === 'verified'
                ? t('mobile.profileSummary.benchmarks.emptyTitleVerified')
                : t('mobile.profileSummary.benchmarks.emptyTitle')
            }
            body={
              term === 'verified'
                ? t('mobile.profileSummary.benchmarks.emptyBodyVerified')
                : t('mobile.profileSummary.benchmarks.emptyBody')
            }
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

const PICKER_INSET = spacing[4];

const styles = StyleSheet.create({
  caption: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[3] },
  picker: { flexDirection: 'row', paddingHorizontal: PICKER_INSET, paddingTop: spacing[2], paddingBottom: spacing[3] },
  empty: { paddingTop: spacing[2] },
});
