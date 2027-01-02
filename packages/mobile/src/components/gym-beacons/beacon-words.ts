import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { GymBeacon } from '../../lib/gym-beacons/gym-beacon-requests';
import type { GymBeaconTrouble } from '../../lib/gym-beacons/gym-beacon-trouble';
import type { HeardDevice } from '../../lib/gym-beacons/heard-devices';
import type { RssiStrength } from '../../lib/ble/rssi-strength';
import type { IconName } from '../icon-map';

/** What staff read when a change did not go through. `offline`: nothing was sent. */
export type BeaconChangeTrouble = GymBeaconTrouble | 'offline';

export function useTroubleWords(): Record<BeaconChangeTrouble, string> {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  return {
    exists: t('mobile.gymBeacons.trouble.exists'),
    limit: t('mobile.gymBeacons.trouble.limit'),
    probation: t('mobile.gymBeacons.trouble.probation'),
    noStaff: t('mobile.gymBeacons.trouble.noStaff'),
    off: t('mobile.gymBeacons.trouble.off'),
    refused: t('mobile.gymBeacons.trouble.refused'),
    busy: common('comment.busy'),
    failed: t('mobile.gymBeacons.trouble.failed'),
    offline: t('mobile.gymBeacons.trouble.offline'),
  };
}

export function useStrengthWords(): Record<RssiStrength, string> {
  const { t } = useTranslation('boards');
  return {
    strong: t('mobile.gymBeacons.strength.strong'),
    good: t('mobile.gymBeacons.strength.good'),
    weak: t('mobile.gymBeacons.strength.weak'),
  };
}

/** Any kind of device can be known by its name, so only one that says it is a TV looks like one. */
export const deviceIcon = (title: string): IconName => (/\btv\b/i.test(title) ? 'tv' : 'bluetooth');

/** What a device is called on screen. A beacon without a name goes by the end of its ID, which is the part that differs. */
export function useDeviceTitle(): (device: GymBeacon | HeardDevice) => string {
  const { t } = useTranslation('boards');
  return useCallback(
    ({ kind, identity, deviceName }) =>
      deviceName ??
      (kind === 'NAME' || kind === 'name' ? identity : t('mobile.gymBeacons.beacon', { end: identity.slice(-4) })),
    [t],
  );
}
