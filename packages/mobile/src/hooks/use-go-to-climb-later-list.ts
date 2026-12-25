import { useCallback } from 'react';
import { useNavigationContainerRef, useRouter } from 'expo-router';
import { resolveAppStackState } from '../lib/phone-split-player';
import { smartPlaylistHref, type SmartPlaylistOpenSource } from '../lib/smart-playlists';

/** What the list's page is called in Discover's stack. */
const LIST_ROUTE = 'smart/[type]';
type ShownRoute = { name: string; params?: { type?: unknown } } | undefined;
/** With Discover's first page under the list, for Back. */
const OVER_DISCOVER = { withAnchor: true };

/**
 * Goes to the Climb later list from wherever the climber is. The one place that
 * knows how, for every "See list".
 *
 * The list lives in a tab. From the tabs it is a push. A page that lies over
 * them (a profile opened by a notification, Settings) goes back to them instead:
 * a push there would put a second set of tabs, tab bar and all, on that page.
 * Does nothing when the list is what is on screen.
 *
 * It does not close a player or a video that covers the tabs. Whoever calls it
 * from one leaves that first (`usePushAfterPlayerDismiss`).
 */
export function useGoToClimbLaterList(): (source: SmartPlaylistOpenSource) => void {
  const router = useRouter();
  const navigationRef = useNavigationContainerRef();
  return useCallback(
    (source) => {
      const list = smartPlaylistHref('CLIMB_LATER', source);
      const isReady = navigationRef.isReady();
      const shown = isReady ? (navigationRef.getCurrentRoute() as ShownRoute) : undefined;
      if (shown?.name === LIST_ROUTE && shown.params?.type === list.params.type) {
        return;
      }
      const appStack = isReady ? resolveAppStackState(navigationRef.getRootState()) : null;
      if (appStack?.routes[appStack.index]?.name === '(tabs)') {
        router.push(list, OVER_DISCOVER);
      } else {
        router.dismissTo(list, OVER_DISCOVER);
      }
    },
    [router, navigationRef],
  );
}
