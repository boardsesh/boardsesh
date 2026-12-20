import { createContext, useCallback, useContext, useRef } from 'react';
import { SHARED_EVENTS, type ProfileChartAction, type ProfileChartId } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';

/**
 * Whether the charts below belong to the viewer's own profile, for the `own`
 * prop of `Profile Chart Interacted`. ProgressTab provides it; the default is
 * `true` to match ProgressView's `isOwnProfile` default.
 */
export const ChartOwnerContext = createContext(true);

/**
 * Returns a tracker that fires `Profile Chart Interacted` at most once per
 * action per mount, so a tooltip tapped twenty times or a pinch that streams
 * move events is one event. A chart given no `chart` id (the session charts)
 * gets a no-op.
 */
export function useChartInteractionTracking(chart: ProfileChartId | undefined) {
  const own = useContext(ChartOwnerContext);
  const firedRef = useRef(new Set<ProfileChartAction>());
  return useCallback(
    (action: ProfileChartAction) => {
      if (chart == null || firedRef.current.has(action)) {
        return;
      }
      firedRef.current.add(action);
      track(SHARED_EVENTS.ProfileChartInteracted, { chart, action, own });
    },
    [chart, own],
  );
}
