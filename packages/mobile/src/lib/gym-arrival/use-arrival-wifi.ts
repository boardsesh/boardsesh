// The gym's own Wi-Fi behind an arrival: iPhone only, and only a network that the
// climber joined through the app (gym-wifi-memory.ts). Read once each time the app
// opens, beside the scan. It asks the climber nothing.
//
// It names the gym and no more. The gym's boards come from its own list, and what
// they amount to is the decision's (arrival-decision.ts).

import { useEffect, useMemo, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { boardUuidOrNull } from '../boards/board-identity';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { useGym, useGymBoards } from '../graphql/hooks';
import type { ArrivalGym } from './arrival-decision';
import { gymOfCurrentWifi, hasKnownGymWifi } from './gym-wifi-memory';

export type ArrivalWifi = {
  wifi: ArrivalGym | null;
  /**
   * There may be a gym to name that nobody has named yet: still reading, or its
   * boards can't be loaded. Then silence doesn't say the climber moved on.
   */
  isUnknown: boolean;
};

const NO_WIFI: ArrivalWifi = { wifi: null, isUnknown: false };

/**
 * The gym's boards as this climber may see them, their own among them: the gym's
 * list leaves out a private one. The list gives no position, and a board made
 * active without one could never be told apart from the next gym's.
 */
function boardsAtGym(
  gym: Pick<ArrivalGym, 'gymUuid' | 'latitude' | 'longitude'>,
  listed: readonly UserBoard[],
  knownBoards: readonly UserBoard[],
): UserBoard[] {
  const listedUuids = new Set(listed.map((board) => board.uuid));
  const unlisted = knownBoards.filter(
    (board) => board.gymUuid === gym.gymUuid && boardUuidOrNull(board.uuid) !== null && !listedUuids.has(board.uuid),
  );
  return [...listed, ...unlisted].map((board) =>
    board.latitude == null || board.longitude == null
      ? { ...board, latitude: gym.latitude, longitude: gym.longitude }
      : board,
  );
}

export function useArrivalWifi({
  userId,
  opening,
  enabled,
  knownBoards,
}: {
  userId: string;
  /** Names the opening. Read once for each. */
  opening: number;
  /** False reads and asks nothing. */
  enabled: boolean;
  knownBoards: readonly UserBoard[];
}): ArrivalWifi {
  const [read, setRead] = useState<{ opening: number; gymUuid: string | null } | null>(null);
  const isRead = read?.opening === opening;
  const mayKnow = enabled && hasKnownGymWifi(userId);
  useEffect(() => {
    if (!mayKnow || isRead) {
      return;
    }
    let isWanted = true;
    void gymOfCurrentWifi(userId).then((gymUuid) => {
      if (isWanted) {
        setRead({ opening, gymUuid });
      }
    });
    return () => {
      isWanted = false;
    };
  }, [mayKnow, isRead, userId, opening]);

  const gymUuid = mayKnow && isRead ? read.gymUuid : null;
  const gymQuery = useGym(gymUuid);
  const boardsQuery = useGymBoards(gymUuid);
  const { data: gym } = gymQuery;
  // A placeholder is the climber's own boards there, never the gym's whole list.
  const listed = boardsQuery.isPlaceholderData ? undefined : boardsQuery.data;
  const isGymLoading = gymQuery.isLoading;
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const wifi = useMemo<ArrivalGym | null>(() => {
    if (gymUuid === null || listed === undefined || isGymLoading) {
      return null;
    }
    const place = {
      gymUuid,
      gymName: gym?.name ?? null,
      latitude: gym?.latitude ?? null,
      longitude: gym?.longitude ?? null,
    };
    return { ...place, boards: boardsAtGym(place, listed, knownBoards.filter(isBoardConfigVisible)) };
  }, [gymUuid, gym, isGymLoading, listed, knownBoards, isBoardConfigVisible]);

  if (!mayKnow || (isRead && gymUuid === null)) {
    return NO_WIFI;
  }
  return { wifi, isUnknown: wifi === null };
}
