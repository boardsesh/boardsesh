import { useMemo } from 'react';
import type { useYouProfileData } from '../../lib/graphql/hooks';
import { flashRedpointColor, layoutChartColor } from './profile-chart-colors';
import type { ChartLegendItem } from './YouCharts';

type ProfileData = ReturnType<typeof useYouProfileData>;

/** Legends for the grade-distribution (by layout) and flash-vs-redpoint charts. */
export function useProgressChartLegends(
  stackedBars: ProfileData['aggregatedStackedBars'],
  flashRedpointBars: ProfileData['aggregatedFlashRedpointBars'],
  colorScheme: Parameters<typeof layoutChartColor>[1],
) {
  const gradeDistLegend = useMemo<ChartLegendItem[] | undefined>(
    () =>
      stackedBars?.legend.map((entry) => ({
        label: entry.label,
        color: layoutChartColor(entry.key, colorScheme),
      })),
    [colorScheme, stackedBars],
  );
  const flashRedpointLegend = useMemo<ChartLegendItem[] | undefined>(
    () =>
      flashRedpointBars?.[0]?.values.map((entry) => ({
        label: entry.label,
        color: flashRedpointColor(entry.key, colorScheme),
      })),
    [flashRedpointBars, colorScheme],
  );
  return { gradeDistLegend, flashRedpointLegend };
}
