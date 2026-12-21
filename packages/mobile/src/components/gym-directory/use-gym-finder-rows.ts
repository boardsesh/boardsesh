// The gym finder's list rows: the gyms with their distance, the expanded gym's
// boards and record, and the loading, error, empty and "50 closest" states.
// `buildGymListRows` (gym-list-rows.ts) does the work; this hook adds the copy
// and the distance origin, and memoizes the result.

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { haversineMeters } from '@boardsesh/gym-finder';
import type { Coords } from '../../lib/use-device-location';
import { buildGymListRows, type FinderGym, type GymListRow } from './gym-list-rows';

type GymFinderRowsArgs = {
  gyms: FinderGym[];
  expandedGymUuid: string | null;
  expandedGymBoards: readonly UserBoard[] | undefined;
  expandedGymBoardsPending: boolean;
  expandedGymDetail: Gym | null;
  selectedId: string | null;
  gymsLoading: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  truncatedTotal: number | null;
  /** Where distances count from: the climber, else the searched place, else none. */
  distanceOrigin: Coords | null;
  distanceLabel: (meters: number) => string | null;
};

export function useGymFinderRows({
  gyms,
  expandedGymUuid,
  expandedGymBoards,
  expandedGymBoardsPending,
  expandedGymDetail,
  selectedId,
  gymsLoading,
  loadFailed,
  onRetry,
  truncatedTotal,
  distanceOrigin,
  distanceLabel,
}: GymFinderRowsArgs): GymListRow[] {
  const { t } = useTranslation('boards');
  const distanceFor = useCallback(
    (gym: FinderGym) => {
      if (!distanceOrigin || !Number.isFinite(gym.latitude) || !Number.isFinite(gym.longitude)) {
        return null;
      }
      const meters = haversineMeters(
        { lat: distanceOrigin.latitude, lng: distanceOrigin.longitude },
        { lat: gym.latitude as number, lng: gym.longitude as number },
      );
      return distanceLabel(meters);
    },
    [distanceOrigin, distanceLabel],
  );
  return useMemo(
    () =>
      buildGymListRows({
        gyms,
        expandedGymUuid,
        expandedGymBoards,
        expandedGymBoardsPending,
        expandedGymDetail,
        selectedId,
        gymsLoading,
        loadFailed,
        onRetry,
        truncatedTotal,
        distanceFor,
        labels: {
          gymsSection: t('mobile.gyms.subtitle'),
          empty: t('mobile.gyms.empty'),
          loadFailed: t('mobile.gyms.loadFailed'),
          loadFailedDetail: t('mobile.gyms.loadFailedDetail'),
          retry: t('mobile.gyms.retry'),
          truncated: (shown: number, total: number) => t('mobile.gyms.truncated', { shown, total }),
        },
      }),
    [
      gyms,
      expandedGymUuid,
      expandedGymBoards,
      expandedGymBoardsPending,
      expandedGymDetail,
      selectedId,
      gymsLoading,
      loadFailed,
      onRetry,
      truncatedTotal,
      distanceFor,
      t,
    ],
  );
}
