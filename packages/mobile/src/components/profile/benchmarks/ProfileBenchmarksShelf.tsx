import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { BenchmarkGradeItem, BenchmarkModel } from '../../../lib/profile-benchmarks/benchmark-model';
import { useOpenBenchmarkGrade } from '../../../lib/profile-benchmarks/use-open-benchmark-grade';
import type { BenchmarkSetupRequest } from '../../../lib/profile-benchmarks/use-profile-benchmarks';
import { useProfileBenchmarks } from '../../../lib/profile-benchmarks/use-profile-benchmarks';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import { PROFILE_STALE_OPACITY } from '../ProfileSummaryView';
import { ProfileBenchmarksCard } from './ProfileBenchmarksCard';
import { useBenchmarkModel } from './use-benchmark-text';

export type ProfileBenchmarksShelfProps = {
  userId: string;
  /** The Profile scope's board and layout; null for every board, where the card names its setup. */
  boardType: string | null;
  layoutId: number | null;
  /** The Profile shows a month or a year, not all time. */
  allTimeCaption: boolean;
  onOpen: (setup: BenchmarkSetupRequest) => void;
  /** The climber's own Profile: a grade opens its unsent benchmarks on the Climbs tab. */
  isSelf?: boolean;
};

/**
 * The Profile's Benchmarks section, connected: it asks `profileBenchmarks` for the scope's board
 * and draws nothing until a setup with at least one benchmark send comes back. A board without a
 * list, a climber with no benchmark send, an offline read and a failed one all leave no gap.
 */
export const ProfileBenchmarksShelf = memo(function ProfileBenchmarksShelf({
  userId,
  boardType,
  layoutId,
  allTimeCaption,
  onOpen,
  isSelf = false,
}: ProfileBenchmarksShelfProps) {
  const scope = useMemo(() => ({ boardType, layoutId }), [boardType, layoutId]);
  const { data, isCurrent } = useProfileBenchmarks({ userId, scope, setup: null });
  const model = useBenchmarkModel(data);
  const openGrade = useOpenBenchmarkGrade(model);
  return (
    <ProfileBenchmarksShelfView
      model={model}
      stale={!isCurrent}
      allTimeCaption={allTimeCaption}
      onOpen={onOpen}
      onSelectGrade={isSelf ? openGrade : undefined}
    />
  );
});

export type ProfileBenchmarksShelfViewProps = {
  /** Null draws nothing: no list on the scope's boards, or no benchmark send yet. */
  model: BenchmarkModel | null;
  /** The answer is the scope before, standing in while the new one loads. */
  stale: boolean;
  allTimeCaption: boolean;
  onOpen: (setup: BenchmarkSetupRequest) => void;
  onSelectGrade?: (row: BenchmarkGradeItem) => void;
};

/** The shelf as drawn, props only: the connected shelf and the stories both render it. */
export const ProfileBenchmarksShelfView = memo(function ProfileBenchmarksShelfView({
  model,
  stale,
  allTimeCaption,
  onOpen,
  onSelectGrade,
}: ProfileBenchmarksShelfViewProps) {
  const setup = model?.setup;
  const open = useCallback(() => {
    if (setup) {
      onOpen(setup);
    }
  }, [setup, onOpen]);
  if (!model) {
    return null;
  }
  return (
    <View
      style={[styles.shelf, stale ? styles.stale : null]}
      accessibilityState={stale ? { busy: true } : undefined}
      testID="profile-benchmarks-shelf"
    >
      <ProfileBenchmarksCard
        model={model}
        allTimeCaption={allTimeCaption}
        onSeeAll={open}
        onSelectGrade={onSelectGrade}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // A connected shelf spaces itself, so a hidden one leaves no gap (the `bare` rhythm).
  shelf: { marginTop: SHELF_SECTION_GAP },
  stale: { opacity: PROFILE_STALE_OPACITY },
});
