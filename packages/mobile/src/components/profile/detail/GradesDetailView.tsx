import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import type { GradePyramidRow, ProfileSummary } from '@boardsesh/profile-stats';
import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { GradePyramid } from '../GradePyramid';
import { ProfileCard } from '../ProfileCard';
import { ProfileSummaryView, type ProfileSummarySection } from '../ProfileSummaryView';
import { useGradeBars, useGradeSummary } from '../use-grade-summary';
import { useProfileFormat } from '../use-profile-format';
import { AngleBars } from './AngleBars';
import { anglesWithSends, gradeRowsByBoard } from './grade-boards';
import { ScopeCaption } from './ScopeCaption';

export type GradesDetailViewProps = {
  summary: ProfileSummary;
  perspective: 'self' | 'other';
  name?: string;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

type PyramidCardProps = {
  rows: readonly GradePyramidRow[];
  perspective: 'self' | 'other';
  name?: string;
  /** A board's name when the card is one board's pyramid in the breakdown. */
  title?: string;
  /** Print the outlined-bar key under the chart. */
  withLegend?: boolean;
};

const PyramidCard = memo(function PyramidCard({ rows, perspective, name, title, withLegend }: PyramidCardProps) {
  const { t } = useProfileFormat();
  const bars = useGradeBars(rows);
  const summary = useGradeSummary(bars, perspective, name);
  if (!summary) {
    return null;
  }
  const hasFlashes = bars.some((bar) => bar.flashes > 0);
  return (
    <ProfileCard
      title={title}
      headline={summary.headline}
      subline={summary.subline}
      summaryAccessibilityLabel={`${summary.headline}. ${summary.subline}`}
    >
      <GradePyramid bars={bars} showFlashes />
      {withLegend && hasFlashes ? (
        <View style={styles.legend}>
          <Text variant="footnote" tone="secondary">
            {t('mobile.profileSummary.grades.legend')}
          </Text>
        </View>
      ) : null}
    </ProfileCard>
  );
});

/**
 * Every grade the scope has a send in, not the card's shortlist: grade, a bar of sends with the
 * flashes outlined, and both counts as numbers. With sends on more than one board family a pyramid per
 * board follows, and with more than one wall angle the angles. Same scope as the Profile, read-only.
 */
export const GradesDetailView = memo(function GradesDetailView({
  summary,
  perspective,
  name,
  bottomInset,
  refreshing,
  onRefresh,
}: GradesDetailViewProps) {
  const { gradePyramid, angles, scope } = summary;
  const sections = useMemo(() => {
    const list: ProfileSummarySection[] = [];
    for (const board of gradeRowsByBoard(gradePyramid)) {
      list.push({
        key: `board-${board.boardType}`,
        rhythm: 'shelf',
        node: (
          <PyramidCard
            rows={board.rows}
            perspective={perspective}
            name={name}
            title={boardTypeLabel(board.boardType)}
          />
        ),
      });
    }
    const angleRows = anglesWithSends(angles);
    if (angleRows.length > 0) {
      list.push({ key: 'angles', rhythm: 'shelf', node: <AngleBars angles={angleRows} /> });
    }
    return list;
  }, [gradePyramid, angles, perspective, name]);
  const hero = useMemo(
    () => (
      <View style={styles.hero}>
        <ScopeCaption scope={scope} />
        <PyramidCard rows={gradePyramid} perspective={perspective} name={name} withLegend />
      </View>
    ),
    [gradePyramid, scope, perspective, name],
  );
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
  hero: { paddingTop: spacing[2] },
  legend: { marginTop: spacing[3] },
});
