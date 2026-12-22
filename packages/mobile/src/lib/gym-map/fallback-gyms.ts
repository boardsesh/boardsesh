import {
  FINDER_BOARD_TYPES,
  HOME_WALL_COORDINATE_DECIMALS,
  isFinderBoardType,
  listingHasRoundedPin,
  localityFromAddress,
  mergeOwnGyms,
  roundCoordinate,
  type FinderBoard,
  type FinderGym,
  type OwnGym,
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
 *
 * The read carries exact coordinates, so it gets the snapshot's pin rule
 * (`listingHasRoundedPin`): a person's listing with no address that places
 * it may be their home, and leaves at 2 dp, approximate and labelled a home
 * wall, which the map hides by default. The read has no board count, so every
 * such pin takes the label, where the snapshot labels only one-board gyms: the
 * side that hides too much, never too little.
 */
export function finderGymFromSearch(gym: GymFinderGym): FinderGym | null {
  const { slug, latitude, longitude } = gym;
  if (!slug || typeof latitude !== 'number' || typeof longitude !== 'number') {
    return null;
  }
  const rounded = listingHasRoundedPin(gym.listingState, gym.address);
  const place = (value: number) => (rounded ? roundCoordinate(value, HOME_WALL_COORDINATE_DECIMALS) : value);
  const boardTypes = [...new Set(gym.boardSummaries.map((board) => board.boardType).filter(isFinderBoardType))].sort(
    (left, right) => (TYPE_ORDER.get(left) ?? 99) - (TYPE_ORDER.get(right) ?? 99),
  );
  return {
    slug,
    name: gym.name,
    lat: place(latitude),
    lng: place(longitude),
    countryCode: null,
    locality: localityFromAddress(gym.address),
    runByGym: gym.listingState === 'RUN_BY_GYM',
    homeWall: rounded,
    approximate: rounded,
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

/**
 * The fallback's gyms with your own merged over them, as the snapshot path
 * merges them (`mergeOwnGyms`): yours always show, home wall or not, with your
 * current details.
 */
export function fallbackWithOwnGyms(gyms: FinderGym[], ownGyms: readonly OwnGym[] | undefined): FinderGym[] {
  if (!ownGyms || ownGyms.length === 0) {
    return gyms;
  }
  const asSnapshot = {
    generatedAt: '',
    gyms,
    bySlug: new Map(gyms.map((gym): [string, FinderGym] => [gym.slug, gym])),
    dropped: { rows: 0, boards: 0 },
  };
  return mergeOwnGyms(asSnapshot, ownGyms).gyms;
}
