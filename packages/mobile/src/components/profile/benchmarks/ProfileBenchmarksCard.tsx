import { memo } from 'react';
import type { BenchmarkGradeItem, BenchmarkModel } from '../../../lib/profile-benchmarks/benchmark-model';
import { ProfileCard } from '../ProfileCard';
import { useProfileFormat } from '../use-profile-format';
import { BenchmarkGradeList } from './BenchmarkGradeList';
import { useBenchmarkText } from './use-benchmark-text';

export type ProfileBenchmarksCardProps = {
  model: BenchmarkModel;
  /**
   * The Profile shows a month or a year: the counts here are every send ever, so the header says
   * "All time" to keep the two apart.
   */
  allTimeCaption?: boolean;
  onSeeAll?: () => void;
  /** Opens a grade's unsent benchmarks: the climber's own Profile only. */
  onSelectGrade?: (row: BenchmarkGradeItem) => void;
};

/**
 * How much of the board's benchmark list (Verified on Kilter) the climber has sent, at one setup:
 * the grade closest to complete in words, the overall count and the setup it is for, then a short
 * list of grades around it. See all opens every grade and the setup picker.
 */
export const ProfileBenchmarksCard = memo(function ProfileBenchmarksCard({
  model,
  allTimeCaption = false,
  onSeeAll,
  onSelectGrade,
}: ProfileBenchmarksCardProps) {
  const { t } = useProfileFormat();
  const text = useBenchmarkText(model);
  if (!text) {
    return null;
  }
  return (
    <ProfileCard
      title={text.title}
      caption={allTimeCaption ? t('mobile.profileSummary.scope.allTime') : undefined}
      action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      headline={text.headline}
      subline={text.subline}
      summaryAccessibilityLabel={`${text.headline}. ${text.subline}`}
    >
      <BenchmarkGradeList rows={model.cardRows} onSelectRow={onSelectGrade} />
    </ProfileCard>
  );
});
