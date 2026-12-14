import type { ProfileSummary } from '@boardsesh/profile-stats';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, useMemo } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import { MonthCalendarGrid } from '../MonthCalendarGrid';
import { ProfileCard } from '../ProfileCard';
import { useProfileFormat } from '../use-profile-format';
import { useWeeksCaption } from '../use-weeks-caption';
import { calendarMonths, type CalendarMonth } from './detail-lists';
import { ScopeCaption, useScopeCaption } from './ScopeCaption';
import { WeekBarsDetail } from './WeekBarsDetail';

export type ClimbingDaysDetailViewProps = {
  summary: ProfileSummary;
  /** The viewer's local date, `YYYY-MM-DD`; rings today in its month. */
  today: string | null;
  bottomInset: number;
  refreshing?: boolean;
  onRefresh?: () => void;
};

const MonthCard = memo(function MonthCard({ item, today }: { item: CalendarMonth; today: string | null }) {
  const { count, monthWithYear, t } = useProfileFormat();
  return (
    <View style={styles.month}>
      <ProfileCard
        title={monthWithYear(item.month)}
        headline={t('mobile.profileSummary.days.monthHeadline', {
          days: count('days', item.climbingDays.filter((date) => date.startsWith(`${item.month}-`)).length),
        })}
      >
        <MonthCalendarGrid month={item.month} climbingDays={item.climbingDays} today={today} />
      </ProfileCard>
    </View>
  );
});

const keyOfMonth = (item: CalendarMonth) => item.month;

/**
 * Volume and consistency, the way the Profile card starts them: how many of the last 12 weeks had
 * climbing, the weeks as full-width bars, then the month calendars of the scope. A month scope is that
 * month, a year is a list of its months, all time is the latest 12 with climbing. Counts days, never a streak.
 */
export const ClimbingDaysDetailView = memo(function ClimbingDaysDetailView({
  summary,
  today,
  bottomInset,
  refreshing = false,
  onRefresh,
}: ClimbingDaysDetailViewProps) {
  const { brandColors } = useTheme();
  const { t, count } = useProfileFormat();
  const { scope, monthSeries, weekSeries, consistency, totals } = summary;
  const months = useMemo(() => calendarMonths(scope, monthSeries), [scope, monthSeries]);
  const headline = useWeeksCaption(consistency, weekSeries);
  const scopeCaption = useScopeCaption(scope);
  const subline = t('mobile.profileSummary.days.scopeLine', {
    days: count('days', totals.climbingDays),
    scope: scopeCaption,
  });

  const header = useMemo(
    () => (
      <View>
        <ScopeCaption scope={scope} />
        <ProfileCard
          title={t('mobile.profileSummary.days.weeksTitle')}
          headline={headline}
          subline={subline}
          summaryAccessibilityLabel={`${headline}. ${subline}`}
        >
          <WeekBarsDetail weeks={weekSeries} />
        </ProfileCard>
      </View>
    ),
    [scope, t, headline, subline, weekSeries],
  );
  const renderItem = useCallback<ListRenderItem<CalendarMonth>>(
    ({ item }) => <MonthCard item={item} today={today} />,
    [today],
  );
  return (
    <FlashList
      data={months}
      renderItem={renderItem}
      keyExtractor={keyOfMonth}
      ListHeaderComponent={header}
      contentContainerStyle={{ paddingTop: spacing[2], paddingBottom: bottomInset + spacing[8] }}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
        ) : undefined
      }
    />
  );
});

const styles = StyleSheet.create({
  month: { marginTop: SHELF_SECTION_GAP },
});
