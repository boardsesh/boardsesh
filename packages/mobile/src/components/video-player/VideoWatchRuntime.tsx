import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { getConnectivitySnapshot, subscribeConnectivity } from '../../lib/connectivity/connectivity-store';
import { getConsentSnapshot, subscribeConsent } from '../../lib/consent-state';
import { isConsentKnown, videoWatches } from '../../lib/video-watches/video-watches';
import { watchHistory } from '../../lib/video-watches/watch-requests';
import { useAuth } from '../../providers/auth-provider';

/**
 * Points the looks that still have to be sent at the signed-in account, and tries again when there may be a
 * signal: back in the app, back online. The player itself sends while somebody watches.
 */
export function VideoWatchRuntime() {
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const account = isAuthenticated ? (userId ?? null) : null;
  const generation = useAuthGeneration();
  useEffect(() => {
    videoWatches.setAccount(account);
    if (!videoWatches.thinksItIsOff) {
      return;
    }
    // They may have switched it on again on another phone. Asked once per start, and only where it was off.
    let isLatest = true;
    watchHistory().then(
      ({ isOn }) => isLatest && videoWatches.setOff(!isOn),
      () => {
        // Still off here, which keeps nothing.
      },
    );
    return () => {
      isLatest = false;
    };
  }, [account, generation]);

  useEffect(() => {
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        videoWatches.flush();
      }
    });
    let wasOffline = getConnectivitySnapshot().effectiveOffline;
    const stopConnectivity = subscribeConnectivity(() => {
      const isOffline = getConnectivitySnapshot().effectiveOffline;
      if (wasOffline && !isOffline) {
        videoWatches.flush();
      }
      wasOffline = isOffline;
    });
    let wasKnown = isConsentKnown();
    const stopConsent = subscribeConsent(() => {
      if (getConsentSnapshot().record?.analytics === 'denied') {
        videoWatches.dropDetail();
      }
      const isKnown = isConsentKnown();
      if (isKnown && !wasKnown) {
        videoWatches.flush();
      }
      wasKnown = isKnown;
    });
    return () => {
      appState.remove();
      stopConnectivity();
      stopConsent();
    };
  }, []);
  return null;
}
