import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import type { ProfileConsistency, ProfileWeekEntry } from '@boardsesh/profile-stats';
import { useProfileFormat } from './use-profile-format';
import { buildWeekBars, consistencyLine, type WeekBar } from './weekly-bars';

export type WeeklyVolumeBarsProps = {
  /** The trailing 12 weeks, oldest first; the last one is the current week. */
  weeks: readonly ProfileWeekEntry[];
  consistency: ProfileConsistency;
};

const PLOT_HEIGHT = 64;
// Room above the tallest bar for its count.
const VALUE_ROOM = 18;
const STUB_HEIGHT = 3;
const BAR_WIDTH_SHARE = '62%';
const LABEL_MAX_FONT_SCALE = 1.3;

/**
 * Sends per week for the trailing 12 weeks, drawn straight on the hero (no card). Height carries
 * the value; the current week is the accent bar. Two counts are printed above their bars, the
 * current week's and the busiest week's, so the scale reads without an axis. A week with no send
 * is a short neutral stub on the baseline: a gap, never a mark of failure. With no send in any of
 * the weeks the plot is left out and only the caption stays. The caption says how many of the
 * weeks had climbing, in words that never mention a streak.
 */
export const WeeklyVolumeBars = memo(function WeeklyVolumeBars({ weeks, consistency }: WeeklyVolumeBarsProps) {
  const { systemColors } = useTheme();
  const { t, count, monthShort } = useProfileFormat();
  const { bars, max } = useMemo(() => buildWeekBars(weeks), [weeks]);
  const line = consistencyLine(consistency, weeks);

  const caption = (() => {
    switch (line) {
      case 'none':
        return t('mobile.profileSummary.weeks.consistencyNone', { total: consistency.totalWeeks });
      case 'thisWeek':
        return t('mobile.profileSummary.weeks.consistencyThisWeek');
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
  const summary = t('mobile.profileSummary.weeks.a11y', {
    count: bars.length,
    max: count('sends', max),
    current: count('sends', currentSends),
    consistency: caption,
  });

  return (
    <View style={styles.root}>
      {max > 0 ? (
        <View accessible accessibilityRole="image" accessibilityLabel={summary}>
          <View style={[styles.plot, { borderBottomColor: systemColors.separator }]}>
            {bars.map((bar) => (
              <WeekColumn key={bar.weekStart} bar={bar} />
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
      ) : null}
      <Text variant="footnote" tone="secondary" style={max > 0 ? styles.caption : null}>
        {caption}
      </Text>
    </View>
  );
});

const WeekColumn = memo(function WeekColumn({ bar }: { bar: WeekBar }) {
  const { systemColors } = useTheme();
  let fill = bar.share > 0 ? systemColors.secondaryLabel : systemColors.tertiaryLabel;
  if (bar.isCurrent) {
    fill = systemColors.accent;
  }
  return (
    <View style={styles.column}>
      {bar.labelled ? (
        <Text
          variant="caption2"
          emphasized={bar.isCurrent}
          tone={bar.isCurrent ? 'primary' : 'secondary'}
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
    </View>
  );
});

const styles = StyleSheet.create({
  root: { marginTop: spacing[3] },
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
