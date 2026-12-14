import { memo, useMemo } from 'react';
import { dayNumbersInMonth } from './calendar-grid';
import { MonthCalendarGrid } from './MonthCalendarGrid';
import { ProfileCard } from './ProfileCard';
import { useProfileFormat } from './use-profile-format';

export type ClimbingDaysCardProps = {
  /** The month shown, `YYYY-MM` (`ProfileSummary.focusMonth`). */
  month: string;
  /** Local dates with any tick, `YYYY-MM-DD` (that month's `ProfileMonthEntry.climbingDays`). */
  climbingDays: readonly string[];
  /** The local date to ring, `YYYY-MM-DD`; null leaves nothing ringed. */
  today: string | null;
  onSeeAll?: () => void;
};

/**
 * One month of climbing days. A climbed day is a filled disc with a bold number (shape and
 * weight, not colour alone); today is ringed. The headline counts days, never a streak.
 */
export const ClimbingDaysCard = memo(function ClimbingDaysCard({
  month,
  climbingDays,
  today,
  onSeeAll,
}: ClimbingDaysCardProps) {
  const { t, count, monthName } = useProfileFormat();
  const dayCount = useMemo(() => dayNumbersInMonth(climbingDays, month).length, [climbingDays, month]);
  return (
    <ProfileCard
      title={t('mobile.profileSummary.days.title')}
      action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      headline={t('mobile.profileSummary.days.headline', { days: count('days', dayCount), month: monthName(month) })}
    >
      <MonthCalendarGrid month={month} climbingDays={climbingDays} today={today} />
    </ProfileCard>
  );
});
