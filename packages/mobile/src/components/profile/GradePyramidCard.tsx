import { gradeDotStripOf, type GradePyramidRow } from '@boardsesh/profile-stats';
import { memo, useMemo } from 'react';
import { View } from 'react-native';
import { GradeDotPlot } from '../you/GradeDotStrip';
import { GradePyramid } from './GradePyramid';
import { ProfileCard } from './ProfileCard';
import { useGradeBars, useGradeSummary } from './use-grade-summary';
import { useProfileFormat } from './use-profile-format';

export type GradePyramidCardProps = {
  /** The scope's rows, hardest first, as `ProfileSummary.gradePyramid`. */
  rows: readonly GradePyramidRow[];
  /** Another climber's profile: third-person headline, named. */
  perspective: 'self' | 'other';
  /** The climber's first name, for the third-person headline. */
  name?: string;
  onSeeAll?: () => void;
};

/**
 * Sends per grade for the scope: a centred bar per grade, or under 12 sends Progress's dot strip
 * (one dot per send). The headline says where the volume sits (the one or two grades
 * with the most sends), not where the ceiling is; the hardest grade is in the sub-line as a fact
 * about the scope. See all opens the Grades screen with the full chart.
 */
export const GradePyramidCard = memo(function GradePyramidCard({
  rows,
  perspective,
  name,
  onSeeAll,
}: GradePyramidCardProps) {
  const { t } = useProfileFormat();
  const bars = useGradeBars(rows);
  const summary = useGradeSummary(bars, perspective, name);
  // The bars run hardest first; the strip reads easiest first, as on Progress.
  const strip = useMemo(
    () => gradeDotStripOf([...bars].reverse().map((bar) => ({ grade: bar.label, count: bar.sends }))),
    [bars],
  );
  if (!summary) {
    return null;
  }
  return (
    <ProfileCard
      title={t('mobile.profileSummary.grades.title')}
      action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      headline={summary.headline}
      subline={summary.subline}
      summaryAccessibilityLabel={`${summary.headline}. ${summary.subline}`}
    >
      {strip ? (
        <View
          testID="profile-grade-dots"
          accessible
          accessibilityRole="image"
          accessibilityLabel={strip.columns
            .map((column) => t('mobile.profileSummary.grades.rowA11y', { grade: column.grade, count: column.count }))
            .join(', ')}
        >
          <GradeDotPlot columns={strip.columns} />
        </View>
      ) : (
        <GradePyramid bars={bars} />
      )}
    </ProfileCard>
  );
});
