import {
  FINDER_BOARD_TYPES,
  isFinderBoardType,
  localityFromAddress,
  type FinderBoard,
  type FinderGym,
} from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';

const TYPE_ORDER: ReadonlyMap<string, number> = new Map(
  FINDER_BOARD_TYPES.map((boardType, index): [string, number] => [boardType, index]),
);

function unconfirmedBoard(boardType: string): FinderBoard {
  return { boardType, src: null, confirmed: false, layoutId: null, sizeId: null, angleState: null, fixedAngle: null };
}

/**
 * A `searchGyms` row in the finder's terms, for the map when the snapshot
 * can't be had (a backend from before it, an unreadable version). Its boards
 * carry no setup source, so every one reads "setup not confirmed", and the
 * read's own angle is never shown (verdict §4.1). Null without a slug or a pin.
 */
export function finderGymFromSearch(gym: GymFinderGym): FinderGym | null {
  const { slug, latitude, longitude } = gym;
  if (!slug || typeof latitude !== 'number' || typeof longitude !== 'number') {
    return null;
  }
  const boardTypes = [...new Set(gym.boardSummaries.map((board) => board.boardType).filter(isFinderBoardType))].sort(
    (left, right) => (TYPE_ORDER.get(left) ?? 99) - (TYPE_ORDER.get(right) ?? 99),
  );
  return {
    slug,
    name: gym.name,
    lat: latitude,
    lng: longitude,
    countryCode: null,
    locality: localityFromAddress(gym.address),
    runByGym: gym.listingState === 'RUN_BY_GYM',
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    // The fallback read carries no logo; the badge shows the board letters.
    logoPath: null,
    boards: gym.boardSummaries
      .filter((board) => isFinderBoardType(board.boardType))
      .map((board) => unconfirmedBoard(board.boardType)),
    boardTypes,
    origin: 'snapshot',
  };
}

export function finderGymsFromSearch(gyms: readonly GymFinderGym[]): FinderGym[] {
  return gyms.map(finderGymFromSearch).filter((gym): gym is FinderGym => gym !== null);
}
