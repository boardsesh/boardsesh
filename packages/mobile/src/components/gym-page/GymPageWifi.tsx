import { memo, useCallback, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { announceQueued } from '../../lib/announce-queued';
import { useVisitedGym } from '../../lib/gym-arrival/use-visited-gym';
import type { GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { useGymPageGuestWifi } from '../../lib/guest-wifi/use-gym-guest-wifi';
import { GymWifiSectionView } from '../gym-wifi/GymWifiSectionView';
import { useGymWifi, type WifiNews } from '../gym-wifi/use-gym-wifi';
import { useRemoveGymWifi } from '../gym-wifi/use-remove-gym-wifi';

export type GymPageWifi = {
  viewerId: string;
  network: GymGuestWifi;
  /** They can save the gym's network. */
  canShare: boolean;
};

type GymPageWifiSectionProps = { wifi: GymPageWifi; onEdit: () => void };

/** "Gym Wi-Fi" on the gym's page. Another account, or another network, starts from nothing. */
export const GymPageWifiSection = memo(function GymPageWifiSection(props: GymPageWifiSectionProps) {
  const { viewerId, network } = props.wifi;
  return <LiveWifiSection key={`${viewerId}:${network.gymUuid}:${network.updatedAt}`} {...props} />;
});

function LiveWifiSection({ wifi: { viewerId, network, canShare }, onEdit }: GymPageWifiSectionProps) {
  const isAtGym = useVisitedGym(viewerId) === network.gymUuid;
  const [news, setNews] = useState<WifiNews | null>(null);
  // In the card and not a toast: this page also opens in the board picker, where iOS draws a toast behind it.
  const tell = useCallback((next: WifiNews) => {
    setNews(next);
    if (Platform.OS === 'ios') {
      announceQueued(next.text);
    }
  }, []);
  const { password, task, isDone, onJoin, onShowPassword, onCopyPassword } = useGymWifi({
    network,
    viewerId,
    isStaff: canShare,
    surface: 'gym_page',
    tell,
  });
  const remove = useRemoveGymWifi(network.gymUuid, tell);
  return (
    <GymWifiSectionView
      ssid={network.ssid}
      access={network.passwordAccess}
      isHere={isAtGym || canShare}
      password={password}
      task={task}
      isDone={isDone}
      news={news}
      onJoin={onJoin}
      onShowPassword={onShowPassword}
      onCopyPassword={onCopyPassword}
      onEdit={network.viewerCanRemove && canShare ? onEdit : undefined}
      onRemove={network.viewerCanRemove ? remove : undefined}
    />
  );
}

/** The gym's network on its page: the read, and whether this viewer can share one. Nothing for somebody signed out. */
export function useGymPageWifi(
  gymUuid: string,
  viewerId: string | undefined,
): { wifi: GymPageWifi | null; canShare: boolean; refetch: () => void } {
  const { data, refetch } = useGymPageGuestWifi(gymUuid, viewerId ?? null);
  const network = data?.network ?? null;
  const canShare = data?.canShare ?? false;
  return {
    wifi: useMemo(
      () => (network !== null && viewerId !== undefined ? { viewerId, network, canShare } : null),
      [network, viewerId, canShare],
    ),
    canShare,
    // `refetch` runs on a disabled query too, and would ask as nobody.
    refetch: useCallback(() => {
      if (viewerId !== undefined) {
        void refetch();
      }
    }, [viewerId, refetch]),
  };
}
