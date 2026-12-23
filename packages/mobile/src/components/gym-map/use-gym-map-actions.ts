import { useMemo } from 'react';
import { Keyboard } from 'react-native';
import { useRouter } from 'expo-router';
import { gymFinderAddMyGymTapped } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { openAppSettings } from '../../lib/open-app-settings';
import { wizardWhereHref } from '../../lib/boards/add-board-wizard';
import type { GymMapActions } from './GymMapStatus';

/**
 * What each button in the panel's state lines does (verdict §4.2). Every input
 * is a stable callback, so the state line doesn't re-render per keystroke.
 */
export function useGymMapActions({
  retry,
  requestLocation,
  goToNearest,
  clearFilters,
  retryPlaces,
  openAllListings,
}: {
  retry: () => void;
  requestLocation: () => unknown;
  goToNearest: (() => void) | undefined;
  clearFilters: () => void;
  retryPlaces: () => void;
  openAllListings: () => void;
}): GymMapActions {
  const router = useRouter();
  return useMemo<GymMapActions>(
    () => ({
      retry,
      allowLocation: () => void requestLocation(),
      openSettings: () => void openAppSettings(),
      goToNearest,
      addGym: () => {
        const event = gymFinderAddMyGymTapped('gyms_map');
        track(event.name, event.properties);
        router.push(wizardWhereHref({ entry: 'empty_state' }));
      },
      clearFilters,
      // The server's text search: home walls and gyms without a pin too.
      searchAllListings: () => {
        Keyboard.dismiss();
        openAllListings();
      },
      retrySearch: retryPlaces,
    }),
    [retry, requestLocation, goToNearest, router, clearFilters, retryPlaces, openAllListings],
  );
}
