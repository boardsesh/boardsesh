import { memo, useCallback, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { announceQueued } from '../../lib/announce-queued';
import { useVisitedGym } from '../../lib/gym-arrival/use-visited-gym';
import type { GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { refreshGuestWifi, useGymPageGuestWifi } from '../../lib/guest-wifi/use-gym-guest-wifi';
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

/** "Gym Wi-Fi" on the gym's page. Another account, or another gym, starts from nothing. */
export const GymPageWifiSection = memo(function GymPageWifiSection(props: GymPageWifiSectionProps) {
  const { viewerId, network } = props.wifi;
  return <CurrentWifiSection key={`${viewerId}:${network.gymUuid}`} {...props} />;
});

/**
 * So does a network that staff changed. Unless the climber has seen the change already: the password can come with a
 * newer name than the page has read, and then the page catches up under the pair it shows.
 */
function CurrentWifiSection(props: GymPageWifiSectionProps) {
  const { ssid, updatedAt } = props.wifi.network;
  const client = useQueryClient();
  const [seen, setSeen] = useState({ updatedAt, version: updatedAt, ahead: null as string | null });
  if (seen.updatedAt !== updatedAt) {
    setSeen({ updatedAt, version: seen.ahead === ssid ? seen.version : updatedAt, ahead: null });
  }
  const onOtherName = useCallback(
    (ahead: string) => {
      setSeen((now) => ({ ...now, ahead }));
      void refreshGuestWifi(client);
    },
    [client],
  );
  return <LiveWifiSection key={seen.version} {...props} onOtherName={onOtherName} />;
}

type LiveWifiSectionProps = GymPageWifiSectionProps & { onOtherName: (ssid: string) => void };

function LiveWifiSection({ wifi: { viewerId, network, canShare }, onEdit, onOtherName }: LiveWifiSectionProps) {
  const isAtGym = useVisitedGym(viewerId) === network.gymUuid;
  const [news, setNews] = useState<WifiNews | null>(null);
  // In the card and not a toast: this page also opens in the board picker, where iOS draws a toast behind it.
  const tell = useCallback((next: WifiNews) => {
    setNews(next);
    if (Platform.OS === 'ios') {
      announceQueued(next.text);
    }
  }, []);
  const { ssid, password, task, isDone, onJoin, onShowPassword, onCopyPassword } = useGymWifi({
    network,
    viewerId,
    isStaff: canShare,
    surface: 'gym_page',
    tell,
    onOtherName,
  });
  const remove = useRemoveGymWifi(network.gymUuid, tell);
  return (
    <GymWifiSectionView
      ssid={ssid}
      access={network.passwordAccess}
      // The server only gives climbers the password at the gym.
      isHere={isAtGym || canShare || password !== null}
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
