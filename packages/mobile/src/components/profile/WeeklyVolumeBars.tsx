import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import type { ProfileConsistency, ProfileWeekEntry } from '@boardsesh/profile-stats';
import { useProfileFormat } from './use-profile-format';
import { buildWeekBars, consistencyLine } from './weekly-bars';

export type WeeklyVolumeBarsProps = {
  /** The trailing 12 weeks, oldest first; the last one is the current week. */
  weeks: readonly ProfileWeekEntry[];
  consistency: ProfileConsistency;
};

const PLOT_HEIGHT = 64;
// Room above the plot for the current week's value.
const VALUE_ROOM = 18;
const STUB_HEIGHT = 3;
const BAR_WIDTH_SHARE = '62%';

/**
 * Sends per week for the trailing 12 weeks, drawn straight on the hero (no card). Height carries
 * the value; the current week is the accent bar and prints its own count. A week with no send is
 * a short neutral stub on the baseline: a gap, never a mark of failure. The busiest week's count
 * is printed once as a quiet axis label, and the caption under the bars says how many of the
 * weeks had climbing, in words that never mention a streak.
 */
export const WeeklyVolumeBars = memo(function WeeklyVolumeBars({ weeks, consistency }: WeeklyVolumeBarsProps) {
  const { systemColors } = useTheme();
  const { t, count, monthShort } = useProfileFormat();
  const { bars, max } = useMemo(() => buildWeekBars(weeks), [weeks]);
  const line = consistencyLine(consistency, weeks);
  const fillOf = (highlighted: boolean, hasValue: boolean) => {
    if (highlighted) {
      return systemColors.accent;
    }
    return hasValue ? systemColors.secondaryLabel : systemColors.tertiaryLabel;
  };

  const caption = (() => {
    switch (line) {
      case 'none':
        return t('mobile.profileSummary.weeks.consistencyNone');
      case 'back':
        return t('mobile.profileSummary.weeks.consistencyBack');
      case 'one':
        return t('mobile.profileSummary.weeks.consistencyOne');
      case 'many':
        return t('mobile.profileSummary.weeks.consistency', {
          active: consistency.activeWeeks,
          total: consistency.totalWeeks,
        });
    }
  })();
  const currentSends = bars.length > 0 ? bars[bars.length - 1].sends : 0;
  const summary = `${t('mobile.profileSummary.weeks.a11y', {
    count: bars.length,
    max: count('sends', max),
    consistency: caption,
  })} ${t('mobile.profileSummary.weeks.current')}: ${count('sends', currentSends)}.`;

  return (
    <View style={styles.root}>
      <View accessible accessibilityRole="image" accessibilityLabel={summary}>
        <View style={styles.axisRow}>
          <Text variant="caption2" tone="tertiary" numeric maxFontSizeMultiplier={1.3}>
            {max > 0 ? max : ''}
          </Text>
        </View>
        <View style={[styles.plot, { borderBottomColor: systemColors.separator }]}>
          {bars.map((bar) => (
            <View key={bar.weekStart} style={styles.column}>
              {bar.isCurrent && bar.sends > 0 ? (
                <Text variant="caption2" emphasized numeric maxFontSizeMultiplier={1.3} style={styles.value}>
                  {bar.sends}
                </Text>
              ) : null}
              <View
                style={[
                  styles.bar,
                  {
                    height: bar.share > 0 ? Math.round(bar.share * PLOT_HEIGHT) : STUB_HEIGHT,
                    backgroundColor: fillOf(bar.isCurrent, bar.share > 0),
                  },
                ]}
              />
            </View>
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
                  maxFontSizeMultiplier={1.3}
                  style={styles.label}
                >
                  {monthShort(bar.monthLabel)}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      </View>
      <Text variant="footnote" tone="secondary" style={styles.caption}>
        {caption}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { marginTop: spacing[4] },
  axisRow: { alignItems: 'flex-end', minHeight: spacing[4] },
  plot: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: PLOT_HEIGHT + VALUE_ROOM,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  column: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  value: { marginBottom: 2 },
  bar: { width: BAR_WIDTH_SHARE, borderTopLeftRadius: borderRadius.sm, borderTopRightRadius: borderRadius.sm },
  labelRow: { flexDirection: 'row', marginTop: spacing[1] },
  labelCell: { flex: 1 },
  // A month name starts under its first week and may run into the empty cells after it.
  label: { width: 40 },
  caption: { marginTop: spacing[2] },
});
