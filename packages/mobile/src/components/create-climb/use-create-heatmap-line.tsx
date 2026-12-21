import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { NudgeViewport, useNudgeViewport, type ViewportBounds } from '../../lib/offline-nudges/nudge-viewport';
import { useTheme } from '../../providers/theme-provider';
import { Text } from '../Text';
import type { HeatLegend } from '../board/heatmap-buckets';
import { HeatmapDownloadLine } from '../board/HeatmapDownloadLine';
import { formatHeatmapClimbCount, HeatmapLegend } from '../board/HeatmapLegend';
import type { CreateHeatmap } from './create-heatmap';

export function useCreateHeatmapLine(
  heatmap: CreateHeatmap | undefined,
  legend: HeatLegend,
  scrollRef: ViewportBounds,
) {
  const { t, i18n } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const viewport = useNudgeViewport(scrollRef);

  // While heat is on, the status line under the tools explains it (or offers the download)
  // in place of the autosave note. Erase hides the heat, and the line with it.
  const heatmapLine = useMemo(() => {
    if (!heatmap?.active) {
      return null;
    }
    if (heatmap.status === 'download') {
      return (
        <NudgeViewport.Provider value={viewport}>
          <HeatmapDownloadLine board={heatmap.downloadBoard} numberOfLines={1} testID="create-heatmap-download" />
        </NudgeViewport.Provider>
      );
    }
    if (heatmap.status === 'error') {
      return (
        <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
          {t('mobile.heatmap.loadFailed')}
        </Text>
      );
    }
    if (heatmap.status === 'unavailable') {
      return (
        <Text variant="caption1" color={systemColors.secondaryLabel} numberOfLines={1}>
          {t('mobile.heatmap.unavailable')}
        </Text>
      );
    }
    if (heatmap.metric === null) {
      return null;
    }
    const count = heatmap.climbCount;
    return (
      <HeatmapLegend
        legend={legend}
        lowLabel={t('mobile.heatmap.legend.fewClimbs')}
        highLabel={t('mobile.heatmap.legend.manyClimbs')}
        allEqualLabel={t('mobile.heatmap.legend.allEqual')}
        scopeLabel={count === null ? null : formatHeatmapClimbCount(t, count, i18n?.language)}
        wrap={false}
        testID="create-heatmap-legend"
      />
    );
  }, [heatmap, legend, viewport, systemColors.secondaryLabel, t, i18n?.language]);

  const onOfferScroll =
    heatmap?.active && heatmap.status === 'download' && heatmap.downloadBoard ? viewport.onScroll : undefined;
  return { heatmapLine, onOfferScroll };
}
