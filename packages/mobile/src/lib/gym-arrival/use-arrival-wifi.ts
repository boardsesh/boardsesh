// The gym's own Wi-Fi behind an arrival: iPhone only, and only a network that the
// climber joined through the app (gym-wifi-memory.ts). Read once each time the app
// opens, beside the scan. It asks the climber nothing.
//
// It names a gym and no more. What is there comes from the server, in two requests:
// the gym for its position, and its own list of boards. Either one failing is the
// same as no Wi-Fi. Nothing settles while this is under way, so it has a limit.

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { boardUuidOrNull } from '../boards/board-identity';
import { gymQueryOptions } from '../graphql/hooks/use-gym';
import { gymBoardsQueryOptions } from '../graphql/hooks/use-gym-boards';
import { getCredentialGeneration } from '../privacy/privacy-cache';
import type { ArrivalWifiGym } from './arrival-decision';
import { isKnownToBeApart, placeOfBoard, type ArrivalPlace } from './arrival-place';
import { hasKnownGymWifi, learnAccessPoint, matchCurrentWifi, type GymWifiMatch } from './gym-wifi-memory';

/** From asking for the network until the gym's boards are here. */
export const WIFI_ANSWER_TIMEOUT_MS = 8_000;
/** A gym doesn't move. */
const GYM_PLACE_STALE_TIME_MS = 5 * 60_000;

type GymAnswer = Pick<ArrivalWifiGym, 'gymUuid' | 'gymName' | 'latitude' | 'longitude'> & {
  /** As the server lists them now, hidden ones too. */
  listed: readonly UserBoard[];
};
/** `gym` null: the network names none, or the server didn't say. */
type Found = { match: GymWifiMatch; gym: GymAnswer | null; credentialGeneration: number };

/** The gym without what only a position can say about it. */
export type WifiGym = Omit<ArrivalWifiGym, 'isOutOfReach'>;

export type ArrivalWifi = {
  gym: WifiGym | null;
  /** There may be a gym to name that nobody has named yet. Never longer than WIFI_ANSWER_TIMEOUT_MS. */
  isPending: boolean;
  /**
   * A serial proves that the climber is at this gym, which may be another than `gym`:
   * the access point the phone is on belongs to it, and to no other. Null when there is
   * none, and when nobody can say where the gym is that it was kept under.
   */
  learnFrom: ((provenGymUuid: string) => void) | null;
};

/**
 * Rejects when either request fails. An old list in the cache is asked for again and
 * never used meanwhile: a board may have gone, or come, since.
 */
async function requestGym(queryClient: QueryClient, gymUuid: string): Promise<GymAnswer | null> {
  const [{ gym }, { gymBoards }] = await Promise.all([
    queryClient.fetchQuery({ ...gymQueryOptions(gymUuid), staleTime: GYM_PLACE_STALE_TIME_MS }),
    queryClient.fetchQuery(gymBoardsQueryOptions(gymUuid)),
  ]);
  return gym
    ? {
        gymUuid,
        gymName: gym.name,
        latitude: gym.latitude ?? null,
        longitude: gym.longitude ?? null,
        listed: gymBoards,
      }
    : null;
}

async function requestWifiGym(queryClient: QueryClient, userId: string): Promise<Found | null> {
  const credentialGeneration = getCredentialGeneration();
  const match = await matchCurrentWifi(userId);
  if (match === null) {
    return null;
  }
  const gym = match.gymUuid === null ? null : await requestGym(queryClient, match.gymUuid).catch(() => null);
  return { match, gym, credentialGeneration };
}

/**
 * The gym's boards as this climber may see them, their own among them: the gym's
 * list leaves out a private one. The list gives no position, and a board made
 * active without one could never be told apart from the next gym's.
 */
export function wifiGymFrom(
  { listed, ...gym }: GymAnswer,
  isSurelyHere: boolean,
  knownBoards: readonly UserBoard[],
  isBoardVisible: (board: UserBoard) => boolean,
): WifiGym {
  const mine = knownBoards.filter((board) => boardUuidOrNull(board.uuid) !== null);
  const listedUuids = new Set(listed.map((board) => board.uuid));
  const boards = [
    ...listed,
    ...mine.filter((board) => board.gymUuid === gym.gymUuid && !listedUuids.has(board.uuid)),
  ].map((board): UserBoard =>
    board.latitude == null || board.longitude == null
      ? { ...board, latitude: gym.latitude, longitude: gym.longitude }
      : board,
  );
  const gymPlace: ArrivalPlace = { ...gym, boardUuid: null };
  // By uuid, because the board the climber is on can be here twice: once from their
  // list, and once as the copy a cold start reads, which has no position.
  const ruledOut = new Set([
    ...boards.map((board) => board.uuid),
    ...mine.filter((board) => isKnownToBeApart(placeOfBoard(board), gymPlace)).map((board) => board.uuid),
  ]);
  return {
    ...gym,
    isSurelyHere,
    isFullList: listed.length > 0,
    boards: boards.filter(isBoardVisible),
    possibleBoards: [
      ...mine.filter((board) => !ruledOut.has(board.uuid)),
      // Not offered, but still there, and as able to be the box as any other.
      ...boards.filter((board) => !isBoardVisible(board)),
    ],
  };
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
  const queryClient = useQueryClient();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const [answer, setAnswer] = useState<{ opening: number; found: Found | null } | null>(null);
  const isAnswered = answer?.opening === opening;
  const mayKnow = enabled && hasKnownGymWifi(userId);

  useEffect(() => {
    if (!mayKnow || isAnswered) {
      return;
    }
    let isWanted = true;
    const answerWith = (found: Found | null) => {
      if (isWanted) {
        isWanted = false;
        setAnswer({ opening, found });
      }
    };
    const timer = setTimeout(() => answerWith(null), WIFI_ANSWER_TIMEOUT_MS);
    requestWifiGym(queryClient, userId).then(answerWith, () => answerWith(null));
    return () => {
      isWanted = false;
      clearTimeout(timer);
    };
  }, [mayKnow, isAnswered, userId, opening, queryClient]);

  const found = mayKnow && isAnswered ? answer.found : null;
  const gym = useMemo(
    () =>
      found === null || found.gym === null
        ? null
        : wifiGymFrom(found.gym, found.match.isKnownAccessPoint, knownBoards, isBoardConfigVisible),
    [found, knownBoards, isBoardConfigVisible],
  );
  const learnFrom = useMemo(() => {
    if (found === null || found.match.accessPoint === null || (found.match.isKnownAccessPoint && found.gym === null)) {
      return null;
    }
    const { ssid, accessPoint } = found.match;
    return (gymUuid: string) => learnAccessPoint({ userId, ssid, gymUuid, accessPoint }, found.credentialGeneration);
  }, [found, userId]);
  return { gym, isPending: mayKnow && !isAnswered, learnFrom };
}
