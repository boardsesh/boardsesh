// Under 12 sends the grade chart is a dot strip: one dot per send in its grade
// colour, grouped by grade. The columns come from `buildGradeDotStrip` on
// Progress and `gradeDotStripOf` on the Profile's Grades card, which draws
// `GradeDotPlot` under its own headline.

import type { RawGradeDotColumn, RawGradeDotStrip } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { gradeBadgeColor } from './profile-chart-colors';

const DOT = 12;
const DOT_GAP = 6;

export const GradeDotStrip = memo(function GradeDotStrip({
  strip,
  filtered,
}: {
  strip: RawGradeDotStrip;
  /** A board or time filter is on: the count is that slice, so it drops "so far". */
  filtered: boolean;
}) {
  const { t } = useTranslation('profile');
  const { systemColors } = useTheme();
  const summaryOptions = { count: strip.totalSends, grade: strip.hardestGrade };
  const summary = filtered
    ? t('stats.gradeDots.summaryFiltered', summaryOptions)
    : t('stats.gradeDots.summary', summaryOptions);
  const columnLabels = strip.columns.map((column) =>
    t('stats.gradeDots.column', { count: column.count, grade: column.grade }),
  );
  return (
    <View
      testID="grade-dot-strip"
      accessible
      accessibilityRole="image"
      accessibilityLabel={[summary, ...columnLabels].join(', ')}
    >
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {summary}
      </Text>
      <GradeDotPlot columns={strip.columns} />
    </View>
  );
});

/** The dots alone, one column per grade. Not an accessibility element: the caller labels it. */
export const GradeDotPlot = memo(function GradeDotPlot({ columns }: { columns: readonly RawGradeDotColumn[] }) {
  return (
    // Columns keep their natural width and wrap instead of shrinking, so a
    // grade label is never cut however many grades there are.
    <View style={styles.plot}>
      {columns.map((column) => (
        <View key={column.grade} style={styles.column}>
          <View style={styles.stack}>
            {Array.from({ length: column.count }, (_, index) => (
              <View
                // oxlint-disable-next-line react/no-array-index-key -- dots are identical and never reorder
                key={index}
                style={[styles.dot, { backgroundColor: gradeBadgeColor(column.grade) }]}
              />
            ))}
          </View>
          <Text variant="subheadline" emphasized numeric>
            {column.grade}
          </Text>
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  plot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-around',
    alignItems: 'flex-end',
    rowGap: spacing[4],
    columnGap: spacing[3],
    marginTop: spacing[4],
  },
  column: { flexShrink: 0, alignItems: 'center', gap: spacing[2] },
  stack: { alignItems: 'center', gap: DOT_GAP },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
});
