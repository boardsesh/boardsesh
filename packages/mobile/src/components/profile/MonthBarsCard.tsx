import type { ProfileMonthEntry } from '@boardsesh/profile-stats';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { barShare } from './bar-scale';
import { monthSlots, type MonthSlot } from './month-slots';
import { ProfileCard } from './ProfileCard';
import { useProfileFormat } from './use-profile-format';

export type MonthBarsCardProps = {
  /** `ProfileSummary.monthSeries`: oldest first, only months with a tick. */
  months: readonly ProfileMonthEntry[];
  /** The month to highlight (`ProfileSummary.focusMonth`), or null. */
  selectedMonth: string | null;
  onSeeAll?: () => void;
};

const PLOT_HEIGHT = 88;
const COLUMN_WIDTH = 40;
const COLUMN_GAP = spacing[1];
const BAR_WIDTH = 22;
const BAR_MIN_SHARE = 0.06;
const STUB_HEIGHT = 3;

/** A slot with its words resolved once by the card, so a column reads no hooks but the theme. */
type MonthColumnItem = MonthSlot & { label: string; accessibilityLabel: string };

type ColumnProps = { item: MonthColumnItem; max: number; selected: boolean };

const MonthColumn = memo(function MonthColumn({ item, max, selected }: ColumnProps) {
  const { systemColors } = useTheme();
  const share = barShare(item.sends ?? 0, max, BAR_MIN_SHARE);
  let fill = share > 0 ? systemColors.secondaryLabel : systemColors.tertiaryLabel;
  if (selected) {
    fill = systemColors.accent;
  }
  return (
    <View style={styles.column} accessible accessibilityLabel={item.accessibilityLabel}>
      <View style={styles.plot}>
        {item.sends === null ? null : (
          <Text variant="caption1" emphasized={selected} numeric tone={selected ? 'primary' : 'secondary'}>
            {item.sends}
          </Text>
        )}
        <View
          style={[
            styles.bar,
            { height: share > 0 ? Math.round(share * PLOT_HEIGHT) : STUB_HEIGHT, backgroundColor: fill },
          ]}
        />
      </View>
      <Text variant="caption1" emphasized={selected} tone={selected ? 'primary' : 'secondary'} numberOfLines={1}>
        {item.label}
      </Text>
    </View>
  );
});

const Gap = () => <View style={styles.gap} />;
const keyOf = (item: MonthColumnItem) => item.month;

/**
 * Sends per month, a bar each, with the count above it and the month name below. A month with
 * nothing logged between two that have ticks is an empty slot with no count, so a gap reads as a
 * gap. The selected month is the accent bar; the strip opens on it.
 */
export const MonthBarsCard = memo(function MonthBarsCard({ months, selectedMonth, onSeeAll }: MonthBarsCardProps) {
  const { t, monthName, monthShort, count } = useProfileFormat();
  const items = useMemo(
    () =>
      monthSlots(months, selectedMonth).map((slot): MonthColumnItem => ({
        ...slot,
        label: monthShort(slot.month),
        accessibilityLabel:
          slot.sends === null
            ? t('mobile.profileSummary.months.emptyA11y', { month: monthName(slot.month) })
            : t('mobile.profileSummary.months.barA11y', {
                month: monthName(slot.month),
                sends: count('sends', slot.sends),
              }),
      })),
    [months, selectedMonth, monthShort, monthName, count, t],
  );
  const max = useMemo(() => months.reduce((best, entry) => Math.max(best, entry.sends), 0), [months]);
  // Ties go to the later month: the more recent of two equal months is the one the climber remembers.
  const busiest = useMemo(
    () =>
      months.reduce<ProfileMonthEntry | null>(
        (best, entry) => (!best || entry.sends >= best.sends ? entry : best),
        null,
      ),
    [months],
  );
  const renderItem = useCallback<ListRenderItem<MonthColumnItem>>(
    ({ item }) => <MonthColumn item={item} max={max} selected={item.month === selectedMonth} />,
    [max, selectedMonth],
  );
  if (!busiest || max === 0) {
    return null;
  }
  const selectedIndex = items.findIndex((item) => item.month === selectedMonth);
  return (
    <ProfileCard
      title={t('mobile.profileSummary.months.title')}
      action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      headline={t('mobile.profileSummary.months.headline', {
        month: monthName(busiest.month),
        sends: count('sends', busiest.sends),
      })}
      subline={t('mobile.profileSummary.months.subline')}
    >
      <View style={styles.list}>
        <FlashList
          horizontal
          data={items}
          renderItem={renderItem}
          keyExtractor={keyOf}
          extraData={selectedMonth}
          ItemSeparatorComponent={Gap}
          initialScrollIndex={selectedIndex >= 0 ? selectedIndex : items.length - 1}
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
