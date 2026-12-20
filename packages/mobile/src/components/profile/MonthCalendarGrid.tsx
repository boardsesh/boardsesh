import { memo, useMemo } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import {
  dayNumbersInMonth,
  firstWeekdayOfLanguage,
  monthWeeks,
  todayNumberInMonth,
  weekdayOrder,
} from './calendar-grid';
import { useProfileFormat } from './use-profile-format';

export type MonthCalendarGridProps = {
  /** The month shown, `YYYY-MM`. */
  month: string;
  /** Local dates with any tick, `YYYY-MM-DD`; dates outside `month` are ignored. */
  climbingDays: readonly string[];
  /** The local date to ring, `YYYY-MM-DD`; null leaves nothing ringed. */
  today: string | null;
};

const DAY_DISC = 34;
const TODAY_RING = 1.5;
// 2023-01-01 is a Sunday: the anchor weekday names are read from.
const SUNDAY_UTC = Date.UTC(2023, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One month as a week grid. A climbed day is a filled disc with a bold number (shape and weight,
 * not colour alone); today is ringed. One accessibility element per month names the climbed days.
 */
export const MonthCalendarGrid = memo(function MonthCalendarGrid({
  month,
  climbingDays,
  today,
}: MonthCalendarGridProps) {
  const { systemColors } = useTheme();
  const { t, language, monthName } = useProfileFormat();
  const firstWeekday = firstWeekdayOfLanguage(language);
  const [year, monthNumber] = month.split('-').map(Number);
  const weeks = useMemo(() => monthWeeks(year, monthNumber - 1, firstWeekday), [year, monthNumber, firstWeekday]);
  const climbedDays = useMemo(() => dayNumbersInMonth(climbingDays, month), [climbingDays, month]);
  const climbed = useMemo(() => new Set(climbedDays), [climbedDays]);
  const todayNumber = todayNumberInMonth(today, month);
  const weekdayLabels = useMemo(() => {
    const format = getCachedDateTimeFormat(language, { weekday: 'narrow', timeZone: 'UTC' });
    return weekdayOrder(firstWeekday).map((weekday) => format.format(new Date(SUNDAY_UTC + weekday * DAY_MS)));
  }, [language, firstWeekday]);

  return (
    <View
      style={styles.grid}
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('mobile.profileSummary.days.gridA11y', {
        month: monthName(month),
        days: climbedDays.join(', '),
      })}
    >
      <View style={styles.week}>
        {weekdayLabels.map((label, index) => (
          <View key={`${index}-${label}`} style={styles.cell}>
            <Text variant="caption1" tone="secondary">
              {label}
            </Text>
          </View>
        ))}
      </View>
      {weeks.map((week) => (
        <View key={week[0].key} style={styles.week}>
          {week.map((cell) => (
            <View key={cell.key} style={styles.cell}>
              {cell.day === null ? null : (
                <DayDisc
                  day={cell.day}
                  climbed={climbed.has(cell.day)}
                  isToday={cell.day === todayNumber}
                  ringColor={systemColors.label}
                />
              )}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
});

function DayDisc({
  day,
  climbed,
  isToday,
  ringColor,
}: {
  day: number;
  climbed: boolean;
  isToday: boolean;
  ringColor: ColorValue;
}) {
  const { brandColors } = useTheme();
  if (climbed) {
    return (
      <View
        style={[
          styles.disc,
          { backgroundColor: brandColors.primaryFill },
          isToday ? [styles.todayRing, { borderColor: ringColor }] : null,
        ]}
      >
        <Text variant="subheadline" emphasized numeric color={brandColors.onPrimary}>
          {day}
        </Text>
      </View>
    );
  }
  return (
    <View style={[styles.disc, isToday ? [styles.todayRing, { borderColor: ringColor }] : null]}>
      <Text variant="subheadline" numeric tone="secondary" emphasized={isToday}>
        {day}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { marginTop: spacing[3], gap: spacing[1] },
  week: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: DAY_DISC + 2 },
  disc: {
    width: DAY_DISC,
    height: DAY_DISC,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayRing: { borderWidth: TODAY_RING },
});
