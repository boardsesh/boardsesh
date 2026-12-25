import { useCallback, useMemo } from 'react';
import { setClimbLaterShelfHidden, useClimbLaterShelfHidden } from '../../../lib/climb-later/climb-later-shelf-state';
import { hapticSelection } from '../../../lib/haptics';
import { trackSettingChanged } from '../../../lib/settings-analytics';
import { useAuth } from '../../../providers/auth-provider';
import { useViewerUserId } from '../../../hooks/use-viewer-user-id';

/**
 * The View options "Show Climb later" switch: the way back for the shelf's ✕.
 * Kept per account on this phone. `null` signed out, when there is no list.
 */
export function useClimbLaterShelfSwitch(): { enabled: boolean; onChange: (enabled: boolean) => void } | null {
  const { isAuthenticated } = useAuth();
  const viewerUserId = useViewerUserId();
  const userId = isAuthenticated ? viewerUserId : null;
  const hidden = useClimbLaterShelfHidden(userId);
  const onChange = useCallback(
    (enabled: boolean) => {
      if (!userId) {
        return;
      }
      hapticSelection();
      setClimbLaterShelfHidden(userId, !enabled);
      trackSettingChanged('climbList', 'climbLaterShelf', enabled);
    },
    [userId],
  );
  return useMemo(() => (userId ? { enabled: !hidden, onChange } : null), [userId, hidden, onChange]);
}
