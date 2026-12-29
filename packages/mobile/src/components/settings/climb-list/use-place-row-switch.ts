import { useCallback, useMemo } from 'react';
import { hapticSelection } from '../../../lib/haptics';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import { useSetting } from '../../../settings/hooks';

/** The View options "Board and gym at the top" switch: the place row above the Climbs list. On by default. */
export function usePlaceRowSwitch(): { enabled: boolean; onChange: (enabled: boolean) => void } {
  const [enabled, setEnabled] = useSetting('climbsPlaceRowShown');
  const onChange = useCallback(
    (next: boolean) => {
      hapticSelection();
      setEnabled(next);
      trackSettingChanged('climbList', 'placeRow', next);
    },
    [setEnabled],
  );
  return useMemo(() => ({ enabled, onChange }), [enabled, onChange]);
}
