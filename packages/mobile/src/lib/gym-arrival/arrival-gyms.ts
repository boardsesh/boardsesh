// The gyms around a position, each with its own list of boards, for a box that
// says no serial and for a climber no box was heard around.
//
// What leaves the phone: the position, once, in `searchBoards`, and then the ids
// of the gyms it named in `gymBoards`. Neither the position nor the answer is
// written anywhere, and the position is kept out of React Query, whose keys
// outlive the read. A failed search says nothing and isn't tried again until the
// next scan.

import type { QueryClient } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
import { haversineMeters } from '@boardsesh/gym-finder';
import { boardUuidOrNull } from '../boards/board-identity';
import { gymBoardsQueryOptions } from '../graphql/hooks/use-gym-boards';
import { requestSearchBoards } from '../graphql/search-boards-request';
import type { Coords, LocationFix } from '../use-device-location';
import type { ArrivalGpsEvidence, ArrivalGym, NearbyGym } from './arrival-decision';
import { SAME_PLACE_METERS } from './arrival-place';

/** The most `searchBoards` gives in one page. More boards than this in reach, and no list counts as whole. */
const SEARCH_LIMIT = 50;
/** Gyms whose own lists are read, nearest first. The rest count as not read. */
export const MAX_GYM_LISTS = 4;

/** Where a listing says it is. */
type Spot = { latitude: number; longitude: number };

type FoundGym = Omit<ArrivalGym, 'latitude' | 'longitude'> & Spot & { isFullList: boolean };

/** What one search found around one position. */
export type SurroundingsAnswer = {
  gyms: readonly FoundGym[];
  /** Public boards in reach that are at no gym. */
  gymless: readonly UserBoard[];
};

function spotOf(listing: { latitude?: number | null; longitude?: number | null }): Spot | null {
  return listing.latitude == null || listing.longitude == null
    ? null
    : { latitude: listing.latitude, longitude: listing.longitude };
}

/** Metres from a position to a listing, or null for a listing that doesn't say where it is. */
export function metersToListing(
  from: Coords,
  listing: { latitude?: number | null; longitude?: number | null },
): number | null {
  const spot = spotOf(listing);
  return spot === null
    ? null
    : haversineMeters({ lat: from.latitude, lng: from.longitude }, { lat: spot.latitude, lng: spot.longitude });
}

/**
 * The server shows a home wall's position to two decimals. This is the furthest
 * the wall can be from that pin (`ROUNDED_PIN_MAX_OFFSET_METERS` in the backend's
 * gym-home-wall-pin.ts).
 */
const ROUNDED_PIN_MAX_OFFSET_METERS = 800;

const hasTwoDecimals = (degrees: number): boolean => Math.abs(degrees * 100 - Math.round(degrees * 100)) < 1e-6;

/** It may be a home wall's rounded pin. An exact pin that happens to look like one is read as one too. */
const isRoundedPin = ({ latitude, longitude }: Spot): boolean => hasTwoDecimals(latitude) && hasTwoDecimals(longitude);

const isInReach = (from: Coords, listing: { latitude?: number | null; longitude?: number | null }): boolean => {
  const meters = metersToListing(from, listing);
  return meters !== null && meters <= SAME_PLACE_METERS;
};

/** One gym's own list. The search leaves out a board whose place is hidden, and this doesn't. */
async function withOwnList(
  queryClient: QueryClient,
  gym: FoundGym,
  isWholeSearch: boolean,
  signal: AbortSignal,
): Promise<FoundGym> {
  let listed: readonly UserBoard[];
  try {
    if (signal.aborted) {
      return gym;
    }
    listed = (await queryClient.fetchQuery(gymBoardsQueryOptions(gym.gymUuid))).gymBoards;
  } catch {
    return gym;
  }
  const searched = new Map(gym.boards.map((board) => [board.uuid, board]));
  const listedUuids = new Set(listed.map((board) => board.uuid));
  const onlySearched = gym.boards.filter((board) => !listedUuids.has(board.uuid));
  return {
    ...gym,
    boards: [
      // The list gives no position, and a board made active without one could
      // never be told apart from the next gym's.
      ...listed.map(
        (board): UserBoard =>
          searched.get(board.uuid) ?? { ...board, latitude: gym.latitude, longitude: gym.longitude },
      ),
      ...onlySearched,
    ],
    // A gym this climber may not list answers with nothing, and a list without a
    // board the search just found is no list of everything there.
    isFullList: isWholeSearch && onlySearched.length === 0,
  };
}

/** Asks the server what is within reach of a position. Rejects when the search fails or is called off. */
export async function requestSurroundings(
  queryClient: QueryClient,
  position: Coords,
  signal: AbortSignal,
): Promise<SurroundingsAnswer> {
  const { searchBoards } = await requestSearchBoards(
    {
      latitude: position.latitude,
      longitude: position.longitude,
      radiusKm: SAME_PLACE_METERS / 1000,
      limit: SEARCH_LIMIT,
    },
    signal,
  );
  // Nearest first, as the server sorts them, so the first board of a gym is the
  // one that says where the gym is.
  const gyms = new Map<string, FoundGym>();
  const gymless: UserBoard[] = [];
  for (const board of searchBoards.boards) {
    const spot = spotOf(board);
    if (spot === null || boardUuidOrNull(board.uuid) === null) {
      continue;
    }
    if (!board.gymUuid) {
      gymless.push(board);
      continue;
    }
    const gym = gyms.get(board.gymUuid);
    gyms.set(
      board.gymUuid,
      gym
        ? { ...gym, boards: [...gym.boards, board] }
        : { gymUuid: board.gymUuid, gymName: board.gymName ?? null, ...spot, boards: [board], isFullList: false },
    );
  }
  const found = [...gyms.values()];
  const read = await Promise.all(
    found.slice(0, MAX_GYM_LISTS).map((gym) => withOwnList(queryClient, gym, !searchBoards.hasMore, signal)),
  );
  return { gyms: [...read, ...found.slice(MAX_GYM_LISTS)], gymless };
}

/**
 * Whether a listing's own position says it is out of reach. Without one, or when
 * the real place may be closer than the pin shown, it says nothing.
 */
function isOutOfReach(from: Coords, listing: { latitude?: number | null; longitude?: number | null }): boolean {
  const spot = spotOf(listing);
  const meters = metersToListing(from, listing);
  if (spot === null || meters === null) {
    return false;
  }
  const offsetMeters = isRoundedPin(spot) ? ROUNDED_PIN_MAX_OFFSET_METERS : 0;
  return meters - offsetMeters > SAME_PLACE_METERS;
}

/**
 * An answer as evidence, from where the climber is now. The climber's own and
 * followed boards are added: one of theirs may be private, or at home, where
 * neither the search nor a gym's list says it is.
 */
export function gpsEvidenceFrom(
  { gyms, gymless }: SurroundingsAnswer,
  fix: LocationFix,
  knownBoards: readonly UserBoard[],
  isBoardVisible: (board: UserBoard) => boolean,
): ArrivalGpsEvidence {
  const mine = knownBoards.filter((board) => boardUuidOrNull(board.uuid) !== null);
  const gymUuids = new Set(gyms.map((gym) => gym.gymUuid));
  const whole = gyms.map((gym): NearbyGym => {
    const listedUuids = new Set(gym.boards.map((board) => board.uuid));
    return {
      ...gym,
      boards: [...gym.boards, ...mine.filter((board) => board.gymUuid === gym.gymUuid && !listedUuids.has(board.uuid))],
      distanceMeters: Math.min(
        ...[gym, ...gym.boards].map((listing) => metersToListing(fix, listing) ?? Number.POSITIVE_INFINITY),
      ),
    };
  });
  const inReach = whole.filter((gym) => gym.distanceMeters <= SAME_PLACE_METERS);
  const gymUuidsInReach = new Set(inReach.map((gym) => gym.gymUuid));
  // By uuid, because the board the climber is on can be here twice: once from
  // their list, and once as the copy a cold start reads, which has no position.
  const ruledOut = new Set(
    mine
      .filter((board) => (board.gymUuid && gymUuidsInReach.has(board.gymUuid)) || isOutOfReach(fix, board))
      .map((board) => board.uuid),
  );
  return {
    accuracyMeters: fix.accuracyMeters,
    ageMs: fix.ageMs,
    gyms: whole.map((gym) => ({ ...gym, boards: gym.boards.filter(isBoardVisible) })),
    otherBoards: [...gymless, ...mine.filter((board) => !(board.gymUuid && gymUuids.has(board.gymUuid)))].filter(
      (board) => isInReach(fix, board),
    ),
    possibleBoards: [
      ...mine.filter((board) => !ruledOut.has(board.uuid)),
      // Not offered, but still there, and as able to be the box as any other.
      ...inReach.flatMap((gym) => gym.boards.filter((board) => !isBoardVisible(board))),
    ],
  };
}
