import type { GradePyramidRow } from '@boardsesh/profile-stats';
import { memo } from 'react';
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
 * Sends per grade for the scope. The headline says where the volume sits (the one or two grades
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
      <GradePyramid bars={bars} />
    </ProfileCard>
  );
});
