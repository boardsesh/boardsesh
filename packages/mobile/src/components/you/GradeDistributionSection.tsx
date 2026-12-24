// Progress's grade distribution: the stacked grade × layout chart, or under
// 12 sends in the current filter the dot strip, which says more with a few dots
// than a chart of mostly empty axis.

import { buildGradeDotStrip, type RawStackedBars } from '@boardsesh/profile-stats';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { SectionHeader } from '../SectionHeader';
import { GradeDotStrip } from './GradeDotStrip';
import { layoutChartColor } from './profile-chart-colors';
import { StackedBarChart, type ChartLegendItem } from './YouCharts';

export const GradeDistributionSection = memo(function GradeDistributionSection({
  stackedBars,
  filtered,
}: {
  stackedBars: RawStackedBars | null;
  /** A board or time filter is on (`hasActiveFilters`). */
  filtered: boolean;
}) {
  const { t } = useTranslation('profile');
  const { colorScheme } = useTheme();
  const strip = useMemo(() => buildGradeDotStrip(stackedBars), [stackedBars]);
  const legend = useMemo<ChartLegendItem[] | undefined>(
    () =>
      stackedBars?.legend.map((entry) => ({
        key: entry.key,
        label: entry.label,
        color: layoutChartColor(entry.key, colorScheme),
      })),
    [colorScheme, stackedBars],
  );
  return (
    <>
      <SectionHeader title={t('stats.gradeDistribution')} />
      <Card style={styles.chartCard}>
        {strip ? (
          <GradeDotStrip strip={strip} filtered={filtered} />
        ) : (
          <StackedBarChart
            bars={stackedBars?.bars ?? null}
            colorBy="layout"
            trackAs="grade_distribution"
            gradeAxis
            emptyLabel={t('empty.noAscentData')}
            legend={legend}
            showYAxisScale
            accessibilityLabel={t('stats.gradeDistributionAria')}
          />
        )}
      </Card>
    </>
  );
});

const styles = StyleSheet.create({
  chartCard: { marginHorizontal: spacing[4] },
});
