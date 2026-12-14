import { useCallback, useState } from 'react';
import type { ProfileChartId } from '@boardsesh/analytics';
import { hapticSelection } from '../../lib/haptics';
import { useChartInteractionTracking } from './use-chart-interaction-tracking';

/** Selected-bar state shared by the stacked and grouped bar charts; a tap selects, buzzes and is tracked. */
export function useBarSelection(interactive: boolean, chart: ProfileChartId | undefined) {
  const trackInteraction = useChartInteractionTracking(chart);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const handlePress = useCallback(
    (index: number) => {
      if (!interactive) {
        return;
      }
      setSelectedIndex(index);
      hapticSelection();
      trackInteraction('tap');
    },
    [interactive, trackInteraction],
  );
  const trackZoom = useCallback(() => trackInteraction('zoom'), [trackInteraction]);
  return { selectedIndex, setSelectedIndex, handlePress, trackZoom };
}
