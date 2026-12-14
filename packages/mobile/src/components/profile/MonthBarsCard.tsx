import type { ProfileMonthEntry } from '@boardsesh/profile-stats';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { barShare } from './bar-scale';
import { ProfileCard } from './ProfileCard';
import { useProfileFormat } from './use-profile-format';

export type MonthBarsCardProps = {
  /** `ProfileSummary.monthSeries`: oldest first, only months with a tick. */
  months: readonly ProfileMonthEntry[];
  /** The month to highlight (`ProfileSummary.focusMonth`), or null. */
  selectedMonth: string | null;
};

const PLOT_HEIGHT = 88;
const COLUMN_WIDTH = 40;
const COLUMN_GAP = spacing[1];
const BAR_WIDTH = 22;
const BAR_MIN_SHARE = 0.06;
const STUB_HEIGHT = 3;

type ColumnProps = { entry: ProfileMonthEntry; max: number; selected: boolean };

const MonthColumn = memo(function MonthColumn({ entry, max, selected }: ColumnProps) {
  const { systemColors } = useTheme();
  const { t, monthShort, monthName } = useProfileFormat();
  const share = barShare(entry.sends, max, BAR_MIN_SHARE);
  let fill = share > 0 ? systemColors.secondaryLabel : systemColors.tertiaryLabel;
  if (selected) {
    fill = systemColors.accent;
  }
  return (
    <View
      style={styles.column}
      accessible
      accessibilityLabel={t('mobile.profileSummary.months.barA11y', {
        month: monthName(entry.month),
        sends: entry.sends,
      })}
    >
      <View style={styles.plot}>
        <Text variant="caption1" emphasized={selected} numeric tone={selected ? 'primary' : 'secondary'}>
          {entry.sends}
        </Text>
        <View
          style={[
            styles.bar,
            {
              height: share > 0 ? Math.round(share * PLOT_HEIGHT) : STUB_HEIGHT,
              backgroundColor: fill,
            },
          ]}
        />
      </View>
      <Text variant="caption1" emphasized={selected} tone={selected ? 'primary' : 'secondary'} numberOfLines={1}>
        {monthShort(entry.month)}
      </Text>
    </View>
  );
});

const Gap = () => <View style={styles.gap} />;
const keyOf = (entry: ProfileMonthEntry) => entry.month;

/**
 * Sends per month, a bar each, with the count above it and the month name below. A month with no
 * tick has no column, never a zero. The selected month is the accent bar; the strip opens on the
 * newest month, which is the selected one for a month scope.
 */
export const MonthBarsCard = memo(function MonthBarsCard({ months, selectedMonth }: MonthBarsCardProps) {
  const { t, monthName, count } = useProfileFormat();
  const max = useMemo(() => months.reduce((best, entry) => Math.max(best, entry.sends), 0), [months]);
  const busiest = useMemo(
    () =>
      months.reduce<ProfileMonthEntry | null>(
        (best, entry) => (!best || entry.sends >= best.sends ? entry : best),
        null,
      ),
    [months],
  );
  const renderItem = useCallback<ListRenderItem<ProfileMonthEntry>>(
    ({ item }) => <MonthColumn entry={item} max={max} selected={item.month === selectedMonth} />,
    [max, selectedMonth],
  );
  if (!busiest || max === 0) {
    return null;
  }
  return (
    <ProfileCard
      title={t('mobile.profileSummary.months.title')}
      headline={t('mobile.profileSummary.months.headline', {
        month: monthName(busiest.month),
        sends: count('sends', busiest.sends),
      })}
      subline={t('mobile.profileSummary.months.subline')}
    >
      <View style={styles.list}>
        <FlashList
          horizontal
          data={months}
          renderItem={renderItem}
          keyExtractor={keyOf}
          extraData={selectedMonth}
          ItemSeparatorComponent={Gap}
          initialScrollIndex={months.length - 1}
          showsHorizontalScrollIndicator={false}
        />
      </View>
    </ProfileCard>
  );
});

const styles = StyleSheet.create({
  list: { marginTop: spacing[4], height: PLOT_HEIGHT + 56, marginHorizontal: -spacing[2] },
  gap: { width: COLUMN_GAP },
  column: { width: COLUMN_WIDTH, alignItems: 'center', gap: spacing[1] },
  plot: { height: PLOT_HEIGHT + 24, justifyContent: 'flex-end', alignItems: 'center', gap: 2 },
  bar: { width: BAR_WIDTH, borderTopLeftRadius: borderRadius.sm, borderTopRightRadius: borderRadius.sm },
});
