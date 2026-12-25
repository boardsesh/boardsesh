import { useCallback } from 'react';
import { useNavigationContainerRef } from 'expo-router';
import { resolveAppStackState } from '../../lib/phone-split-player';
import { isAnySheetVisible } from '../../lib/sheet-visibility-store';
import { isToastInSight } from '../../lib/toast-in-sight';

/** The player's own page, which every other page and sheet opens over. */
const PLAYER_ROUTE = 'play';

/**
 * Whether the climber can see the player when asked: nothing else is open over
 * it. For words that arrive long after the tap. The pane beside the tabs has no
 * page of its own; it is in sight where a toast is.
 */
export function useIsPlayerInSight(isPane: boolean): () => boolean {
  const navigationRef = useNavigationContainerRef();
  return useCallback(() => {
    if (!navigationRef.isReady()) {
      return false;
    }
    const rootState: unknown = navigationRef.getRootState();
    if (isPane) {
      return isToastInSight(rootState);
    }
    const appStack = resolveAppStackState(rootState);
    return !isAnySheetVisible() && appStack?.routes[appStack.index]?.name === PLAYER_ROUTE;
  }, [isPane, navigationRef]);
}
