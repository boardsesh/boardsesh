import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { getConnectivitySnapshot, subscribeConnectivity } from '../../lib/connectivity/connectivity-store';
import { subscribeConsent } from '../../lib/consent-state';
import { learnDetail, learnWatchHistory, settleDetail, videoWatches } from '../../lib/video-watches/video-watches';
import { useAuth } from '../../providers/auth-provider';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';

/**
 * Points the looks that still have to be sent at the signed-in account, and tries again when there may be a
 * signal: back in the app, back online. The player itself sends while somebody watches.
 */
export function VideoWatchRuntime() {
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const account = isAuthenticated ? (userId ?? null) : null;
  const generation = useAuthGeneration();
  const { canWatch } = useClimbVideoAccess();
  useEffect(() => videoWatches.setAccount(account), [account, generation]);
  useEffect(() => {
    if (!canWatch || account === null) {
      return;
    }
    if (videoWatches.thinksItIsOff) {
      // They may have switched it on again on another phone. Asked once per start, and only where it was off.
      void learnWatchHistory();
    } else {
      learnDetail();
    }
    return subscribeConsent(learnDetail);
  }, [account, generation, canWatch]);

  useEffect(() => {
    // The looks, and the question about how they watch when that got no answer the last time.
    const tryAgain = () => {
      videoWatches.flush();
      if (canWatch) {
        learnDetail();
      }
    };
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        tryAgain();
      }
    });
    let wasOffline = getConnectivitySnapshot().effectiveOffline;
    const stopConnectivity = subscribeConnectivity(() => {
      const isOffline = getConnectivitySnapshot().effectiveOffline;
      if (wasOffline && !isOffline) {
        tryAgain();
      }
      wasOffline = isOffline;
    });
    const stopConsent = subscribeConsent(settleDetail);
    return () => {
      appState.remove();
      stopConnectivity();
      stopConsent();
    };
  }, [canWatch]);
  return null;
}
