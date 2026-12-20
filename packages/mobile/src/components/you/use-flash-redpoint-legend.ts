import { useMemo } from 'react';
import type { useYouProfileData } from '../../lib/graphql/hooks';
import { flashRedpointColor } from './profile-chart-colors';
import type { ChartLegendItem } from './YouCharts';

type ProfileData = ReturnType<typeof useYouProfileData>;

/** Legend for the flash-vs-redpoint chart. The grade legend lives in `GradeDistributionSection`. */
export function useFlashRedpointLegend(
  flashRedpointBars: ProfileData['aggregatedFlashRedpointBars'],
  colorScheme: Parameters<typeof flashRedpointColor>[1],
): ChartLegendItem[] | undefined {
  return useMemo(
    () =>
      flashRedpointBars?.[0]?.values.map((entry) => ({
        label: entry.label,
        color: flashRedpointColor(entry.key, colorScheme),
      })),
    [flashRedpointBars, colorScheme],
  );
}
