import type { ProfileWeekEntry } from '@boardsesh/profile-stats';
import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { useProfileFormat } from '../use-profile-format';
import { buildWeekBars, type WeekBar } from '../weekly-bars';

export type WeekBarsDetailProps = {
  /** The trailing 12 weeks, oldest first; the last one is the current week. */
  weeks: readonly ProfileWeekEntry[];
};

const PLOT_HEIGHT = 120;
const VALUE_ROOM = 20;
const STUB_HEIGHT = 3;
const LABEL_MAX_FONT_SCALE = 1.3;

type ColumnProps = { bar: WeekBar; selected: boolean; label: string; onSelect: (weekStart: string) => void };

const WeekColumn = memo(function WeekColumn({ bar, selected, label, onSelect }: ColumnProps) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onSelect(bar.weekStart), [onSelect, bar.weekStart]);
  let fill = bar.share > 0 ? systemColors.secondaryLabel : systemColors.tertiaryLabel;
  if (selected) {
    fill = systemColors.accent;
  }
  return (
    <PressableSurface
      feedback="none"
      onPress={handlePress}
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={styles.column}
    >
      {bar.sends > 0 ? (
        <Text
          variant="caption2"
          emphasized={selected}
          tone={selected ? 'primary' : 'secondary'}
          numeric
          maxFontSizeMultiplier={LABEL_MAX_FONT_SCALE}
          style={styles.value}
        >
          {bar.sends}
        </Text>
      ) : null}
      <View
        style={[
          styles.bar,
          { height: bar.share > 0 ? Math.round(bar.share * PLOT_HEIGHT) : STUB_HEIGHT, backgroundColor: fill },
        ]}
      />
    </PressableSurface>
  );
});

/**
 * The last 12 weeks at full width. Every week with a send prints its count; tapping a week selects
 * it and the line under the chart says its sends and climbing days in words. The selected week is the
 * accent bar and also the one the sentence names, so colour never carries it alone. A week with no
 * send is a short stub: a gap, not a failure. The current week starts selected.
 */
export const WeekBarsDetail = memo(function WeekBarsDetail({ weeks }: WeekBarsDetailProps) {
  const { systemColors } = useTheme();
  const { t, count, monthShort, shortDate } = useProfileFormat();
  const { bars } = useMemo(() => buildWeekBars(weeks), [weeks]);
  const [selectedWeek, setSelectedWeek] = useState<string | null>(null);
  const activeWeek = selectedWeek ?? (weeks.length > 0 ? weeks[weeks.length - 1].weekStart : null);

  const readout = useCallback(
    (week: ProfileWeekEntry) =>
      t('mobile.profileSummary.days.weekReadout', {
        date: shortDate(week.weekStart),
        sends: count('sends', week.sends),
        days: count('days', week.climbingDays),
      }),
    [t, count, shortDate],
  );
  const labelled = useMemo(
    () => bars.map((bar, index) => ({ bar, label: readout(weeks[index]) })),
    [bars, weeks, readout],
  );
  const selected = labelled.find(({ bar }) => bar.weekStart === activeWeek);

  return (
    <View style={styles.root}>
      <Text variant="subheadline" emphasized style={styles.readout} accessibilityLiveRegion="polite">
        {selected?.label ?? ''}
      </Text>
      <View style={[styles.plot, { borderBottomColor: systemColors.separator }]}>
        {labelled.map(({ bar, label }) => (
          <WeekColumn
            key={bar.weekStart}
            bar={bar}
            label={label}
            selected={bar.weekStart === activeWeek}
            onSelect={setSelectedWeek}
          />
        ))}
      </View>
      <View style={styles.labelRow}>
        {bars.map((bar) => (
          <View key={bar.weekStart} style={styles.labelCell}>
            {bar.monthLabel ? (
              <Text
                variant="caption2"
                tone="secondary"
                numberOfLines={1}
                maxFontSizeMultiplier={LABEL_MAX_FONT_SCALE}
                style={styles.label}
              >
                {monthShort(bar.monthLabel)}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { marginTop: spacing[3] },
  readout: { marginBottom: spacing[2], minHeight: 20 },
  plot: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: PLOT_HEIGHT + VALUE_ROOM,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // A tall column: the whole height of the plot is the touch target.
  column: { flex: 1, height: PLOT_HEIGHT + VALUE_ROOM, alignItems: 'center', justifyContent: 'flex-end' },
  value: { marginBottom: 2 },
  bar: { width: '62%', borderTopLeftRadius: borderRadius.sm, borderTopRightRadius: borderRadius.sm },
  labelRow: { flexDirection: 'row', marginTop: spacing[1] },
  labelCell: { flex: 1 },
  label: { width: 40 },
});
