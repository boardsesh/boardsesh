import { useTranslation } from 'react-i18next';
import type { ConnectivityReason, ConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { useConnectivityField } from '../../lib/connectivity/use-connectivity';
import { useConnectivityBannerEnabled, useFeatureFlagsResolved } from '../../providers/feature-flags-provider';

/** Hoisted so the store subscription stays put (see `useConnectivityField`). */
function selectOutageReason(snapshot: ConnectivitySnapshot): ConnectivityReason | null {
  return snapshot.effectiveOffline ? snapshot.reason : null;
}

/**
 * The outage as the player's top bar says it ("No signal"), or null. The app's
 * floating banner would cover the action row, so the full-screen player uses the
 * banner's own short words here, behind the banner's kill switch (#9009). The
 * pane sits inside the tabs, where the banner shows, so it passes `enabled: false`.
 */
export function usePlayerOutageCaption(enabled: boolean): string | null {
  const { t } = useTranslation('common');
  const flagsResolved = useFeatureFlagsResolved();
  const bannerEnabled = useConnectivityBannerEnabled();
  const reason = useConnectivityField(selectOutageReason);
  if (!enabled || !flagsResolved || !bannerEnabled) {
    return null;
  }
  switch (reason) {
    case 'device_offline':
      return t('mobile.connectivity.noSignal.pill');
    case 'backend_unreachable':
      return t('mobile.connectivity.serverDown.pill');
    case 'offline_mode':
      return t('mobile.connectivity.offlineMode.pill');
    case null:
      return null;
  }
}
